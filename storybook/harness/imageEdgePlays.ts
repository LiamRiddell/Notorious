/// <reference lib="dom" />
/**
 * @module
 * An image's border and corners (#180, ADR-0124): its toolbar's Corners opens a slider, and
 * letting go of it rounds the image in one change; a border rings the picture inset by its
 * thickness, both rounded alike.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { closeStylePopover, openWithPointer, slideTo } from "./popoverPlays.ts";
import { runsSince, selectAndSeeToolbar, toolbarElement } from "./toolbarPlays.ts";

/**
 * The image's card part named `part`, or null.
 */
function cardPart(id: string, part: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-block="${id}"] [data-image-${part}]`,
  );
}

/**
 * Corners from the toolbar round the image as one change; a border then rings the picture
 * inset by its thickness, the two rounded alike.
 */
export async function bordersAndCorners(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "image-alt");
  const corners = expectDefined(
    toolbarElement().querySelector<HTMLElement>(
      '[data-control^="style.corners."]',
    ) ?? undefined,
    "the image's Corners",
  );
  // Open the Corners slider and let go at 24, which must be one change and round the picture.
  const popup = await openWithPointer(corners.dataset["control"] ?? "");
  const part = expectDefined(
    popup.querySelector<HTMLElement>('[data-part="corners"]') ?? undefined,
    "the Corners row",
  );
  const slider = expectDefined(
    part.querySelector("input") ?? undefined,
    "the slider",
  );
  const from = state.log().length;
  slideTo(slider, 24);
  await animationFrames(2);
  part.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  // Closing the popover sets its session as one change (#1708).
  await closeStylePopover();
  await waitUntil(
    () => state.block("image-alt")?.style.cornerRadius === 24,
    "the corners 24",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change as it closed");
  await waitUntil(
    () => cardPart("image-alt", "picture")?.style.borderRadius === "24px",
    "the picture rounded",
  );
  expectEqual(
    cardPart("image-alt", "border"),
    null,
    "no border until one is chosen",
  );
  state.run("board.block.style", {
    ids: ["image-alt"],
    patch: { border: "blue", borderWidth: 8 },
  });
  await expectRingedPicture();
}

/**
 * Waits for the border of image-alt and checks it rings the picture, inset by its thickness,
 * both rounded alike.
 */
async function expectRingedPicture(): Promise<void> {
  await waitUntil(
    () => cardPart("image-alt", "border") !== null,
    "the border drawn",
  );
  // The ring takes the corners the image was given; the picture inside takes them less the border.
  const ring = expectDefined(
    cardPart("image-alt", "border") ?? undefined,
    "the ring",
  );
  expectEqual(ring.style.borderRadius, "24px", "the ring's corners");
  const picture = expectDefined(
    cardPart("image-alt", "picture") ?? undefined,
    "the picture",
  );
  expectEqual(
    picture.style.borderRadius,
    "16px",
    "the picture's corners, less the border",
  );
  const inside = picture.getBoundingClientRect();
  const outside = ring.getBoundingClientRect();
  expectTrue(
    inside.left > outside.left && inside.top > outside.top,
    "the picture inset",
  );
}
