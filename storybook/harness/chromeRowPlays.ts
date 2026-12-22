/// <reference lib="dom" />
/**
 * @module
 * The board chrome rows of the visual pass (#1872, #3453): V24, the comment pin and the card that
 * opens beside it, and V25, the chip at the canvas edge that points to a collaborator off screen.
 * Each is read at 25%, 34%, 36%, 100% and 400% (the zooms of `expectHeldSize`) in the theme the
 * story runs in (the runner runs every story in both) and held to the token its row names: a pin is
 * `comment-pin-size` square with a 1 px `border` and the `shadow-card` lift, its card opens
 * `comment-pin-size` plus `chrome-gap` to its right (36 px, `chip-lg`); an edge chip is five
 * `space-unit` high on `shadow-xs`, its middle `EDGE_INSET` (18) px in from the edge. Both hold
 * their size on screen at every zoom. The rows carry no reference whiteboard value, so the tokens
 * are ours and the rows say so.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { expectDefined, expectNear, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, waitForSteadyCamera } from "./gestures.ts";
import { EDGE_INSET } from "../../packages/app/src/edgeChips.ts";
import {
  expectBorderIs,
  expectCornerIs,
  expectInsetIs,
  expectSquareOf,
} from "./chromeRowChecks.ts";
import { expectHeldReadings, HELD_SIZE_ZOOMS, readElement, type SizeReading } from "./heldSize.ts";
import { expectShadowToken, parseRgb, tokenColor, tokenLength } from "./visualRowPlays.ts";

/**
 * The zooms every chrome row is read at, from the smallest up, so a play ends on the 400% camera its
 * pictures hold (#3701).
 */
const CHROME_ZOOMS: readonly number[] = [...HELD_SIZE_ZOOMS].sort((smaller, larger) =>
  smaller - larger
);

/**
 * The pin of the thread on the sticky, once drawn.
 */
function pinButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-comment-pin='t-sticky'] > button");
}

/**
 * The card a pin opened, once drawn.
 */
function pinCard(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-comment-pin='t-sticky'] .nui-comment-card-place",
  );
}

/**
 * Checks one reading of the pin: `comment-pin-size` square, a 1 px border in the token its state
 * names (`selection` while unread, `border` otherwise), the `shadow-card` lift, a round corner
 * of `radius-full` and a square tail corner.
 */
function pinHolds(pin: HTMLElement, zoom: number): void {
  const style = getComputedStyle(pin);
  const unread = pin.getAttribute("data-comment-state") === "unread";
  expectSquareOf(
    pin.getBoundingClientRect(),
    tokenLength("--comment-pin-size"),
    `the pin at ${zoom}`,
  );
  expectBorderIs(
    { width: style.borderTopWidth, color: parseRgb(style.borderTopColor) },
    { width: "1px", color: tokenColor(unread ? "--selection" : "--border") },
    `the pin at ${zoom}`,
  );
  expectShadowToken(style.boxShadow, "--shadow-card", `the pin's shadow at ${zoom}`);
  expectCornerIs(
    parseFloat(style.borderTopLeftRadius),
    tokenLength("--radius-full"),
    `the pin's round corner at ${zoom}`,
  );
  expectCornerIs(parseFloat(style.borderBottomLeftRadius), 0, `the pin's tail corner at ${zoom}`);
}

/**
 * Checks the card opens `comment-pin-size` plus `chrome-gap` to the right of the pin.
 */
function pinCardHolds(pin: HTMLElement, card: HTMLElement, zoom: number): void {
  const expected = tokenLength("--comment-pin-size") + tokenLength("--chrome-gap");
  expectNear(
    card.getBoundingClientRect().left - pin.getBoundingClientRect().left,
    expected,
    1,
    `the card's place beside the pin at ${zoom}`,
  );
}

/**
 * Puts the middle of the sticky, where its pin is anchored, at the middle of the canvas at `zoom`.
 */
async function centerPinAt(zoom: number): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  const middle = expectDefined(state.blockOnScreen("sticky-one"), "the sticky on screen");
  const boardX = camera.x + middle.x / camera.zoom;
  const boardY = camera.y + middle.y / camera.zoom;
  state.setCamera({
    x: boardX - state.canvas.clientWidth / 2 / zoom,
    y: boardY - state.canvas.clientHeight / 2 / zoom,
    zoom,
  });
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(4);
}

/**
 * The comment pin (V24) at 25%, 100% and 400%: its size, border, lift and corners hold the tokens
 * and the size on screen, and the card a click opens sits where the tokens put it.
 */
export async function commentPinRowsMeasured(): Promise<void> {
  await settledHarness();
  await waitUntil(() => pinButton() !== null, "the sticky's pin");
  const readings: SizeReading[] = [];
  for (const zoom of CHROME_ZOOMS) {
    await centerPinAt(zoom);
    await waitUntil(() => pinButton() !== null, `the pin at ${zoom}`);
    const pin = expectDefined(pinButton() ?? undefined, "the pin");
    pinHolds(pin, zoom);
    readings.push(readElement(pin, zoom));
    pin.click();
    await waitUntil(() => pinCard() !== null, `the card at ${zoom}`);
    pinCardHolds(pin, expectDefined(pinCard() ?? undefined, "the card"), zoom);
    pin.click();
    await waitUntil(() => pinCard() === null, `the card closed at ${zoom}`);
  }
  expectHeldReadings("the comment pin", readings);
}

/**
 * Someone with their pointer at board point `cursor`.
 */
function pointing(cursor: { x: number; y: number }): PresenceEntry {
  return { session: "peer-ayo", name: "Ayo", kind: "person", cursor, selection: [] };
}

/**
 * The chip layer, whose size the chip is placed in.
 */
function chipLayer(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-edge-chips]");
  if (found === null) throw new StoryCheckError("no chip layer");
  return found;
}

/**
 * Checks one reading of the chip: five `space-unit` high, at least as wide, on `shadow-xs`, and
 * its middle `18` px in from the right edge.
 */
function chipHolds(chip: HTMLElement, zoom: number): void {
  const box = chip.getBoundingClientRect();
  expectSquareOf(box, tokenLength("--space-unit") * 5, `the chip at ${zoom}`);
  // A Tailwind shadow utility computes to its empty ring layers and then the lift itself.
  const lift = getComputedStyle(chip).boxShadow.replaceAll(
    "rgba(0, 0, 0, 0) 0px 0px 0px 0px, ",
    "",
  );
  expectShadowToken(lift, "--shadow-xs", `the chip's shadow at ${zoom}`);
  const canvas = chipLayer().getBoundingClientRect();
  expectInsetIs(
    canvas.right - (box.left + box.width / 2),
    EDGE_INSET,
    `the chip's inset at ${zoom}`,
  );
}

/**
 * The edge chip (V25) at 25%, 100% and 400%: a collaborator far off to the right puts a chip on
 * the right edge whose size, lift and inset are the same at every zoom.
 */
export async function edgeChipRowsMeasured(): Promise<void> {
  await settledHarness();
  const readings: SizeReading[] = [];
  for (const zoom of CHROME_ZOOMS) {
    // Zoom first, then put Ayo's pointer far off to the right of the view the zoom shows.
    const store = useBoardStore.getState();
    const camera = expectDefined(store.camera ?? undefined, "the camera");
    store.setCamera({ ...camera, zoom });
    await animationFrames(4);
    const now = expectDefined(useBoardStore.getState().camera ?? undefined, "the camera");
    const layer = chipLayer();
    store.setPeers([pointing({
      x: now.x + layer.clientWidth * 4 / now.zoom,
      y: now.y + layer.clientHeight / 2 / now.zoom,
    })]);
    await waitUntil(
      () => document.querySelector("[data-edge-chip='peer-ayo']") !== null,
      `the chip at ${zoom}`,
    );
    const chip = expectDefined(
      document.querySelector<HTMLElement>("[data-edge-chip='peer-ayo']") ?? undefined,
      "the chip",
    );
    chipHolds(chip, zoom);
    readings.push(readElement(chip, zoom));
  }
  expectHeldReadings("the edge chip", readings);
}
