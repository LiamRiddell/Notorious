/// <reference lib="dom" />
/**
 * @module
 * Play steps for a picture arriving in an image's card (#160): the placeholder is the block's
 * size with no picture; a picture that arrives for a card that waited is clear when it appears and
 * whole after 150 ms, its transition set; and a card drawn with its picture ready shows it whole
 * with no transition.
 */
import { PICTURE_FADE_MS } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { EASING, motionPolicy } from "@notorious/ui/motion";

/**
 * The image card's element.
 */
async function card(state: "waiting" | "ready"): Promise<HTMLElement> {
  await waitUntil(
    () =>
      document.querySelector(`[data-image-card][data-state="${state}"]`) !==
        null,
    `the ${state} card`,
  );
  return expectDefined(
    document.querySelector<HTMLElement>(
      `[data-image-card][data-state="${state}"]`,
    ) ?? undefined,
    "the card",
  );
}

/**
 * The card's picture element.
 */
function picture(root: HTMLElement): HTMLImageElement {
  return expectDefined(root.querySelector("img") ?? undefined, "the picture");
}

/**
 * Whether the reader asks for reduced motion in this page.
 */
function still(): boolean {
  return motionPolicy.reduced();
}

/**
 * A card still waiting is the block's size, with a placeholder and no picture.
 */
export async function placeholderHasTheBlocksSize(): Promise<void> {
  const root = await card("waiting");
  expectEqual(root.style.width, "320px", "the block's width");
  expectEqual(root.style.height, "200px", "the block's height");
  expectEqual(root.querySelector("img"), null, "no picture yet");
  expectTrue(
    (root.textContent ?? "").includes("A harbor at dawn"),
    "it names the picture",
  );
}

/**
 * The picture arrives clear and is whole 150 ms on.
 */
export async function pictureFadesInWhenItArrives(): Promise<void> {
  await card("waiting");
  const root = await card("ready");
  const image = picture(root);
  if (still()) {
    expectEqual(image.style.transition, "", "no fade for reduced motion");
    return;
  }
  // The fade eases as the kit's standard curve does (ADR-0402), which the browser reads back with
  // spaces after its commas.
  expectEqual(
    image.style.transition.replaceAll(" ", ""),
    `opacity ${PICTURE_FADE_MS}ms ${EASING["ease-standard"]}`.replaceAll(" ", ""),
    "a 150 ms fade on the standard curve",
  );
  await waitUntil(
    () => getComputedStyle(image).opacity === "1",
    "the picture to be whole",
  );
}

/**
 * A card drawn with its picture ready shows it whole at once, with no fade.
 */
export async function readyPictureShowsAtOnce(): Promise<void> {
  const root = await card("ready");
  const image = picture(root);
  expectEqual(getComputedStyle(image).opacity, "1", "whole at once");
  expectEqual(
    image.style.transition,
    "",
    "no fade for a card that did not wait",
  );
}
