/// <reference lib="dom" />
/**
 * @module
 * Crop mode's plays (#180, ADR-0124): a double click on an image opens crop mode, the whole picture
 * faint behind the part kept inside eight handles and the crop toolbar; the right handle dragged
 * 100 pixels left and Enter crop it as one change, which Ctrl+Z takes back; Escape leaves the crop
 * as it was; and 1:1 then Done keeps the largest square in the middle of the picture.
 */
import { boardToScreen } from "@notorious/canvas";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince, selectAndSeeToolbar, toolbarControl } from "./toolbarPlays.ts";

/**
 * Crop mode's overlay, or null while it is not open.
 */
function cropMode(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-crop-mode]");
}

/**
 * A crop handle's element.
 */
function cropHandle(handle: string): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>(`[data-crop-handle="${handle}"]`) ??
      undefined,
    `the ${handle} handle`,
  );
}

/**
 * A crop toolbar button by its name: its accessible name, else the words it shows.
 */
function cropButton(name: string): HTMLButtonElement {
  const buttons = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[data-crop-toolbar] button",
    ),
  ];
  const found = buttons.find((button) =>
    button.getAttribute("aria-label") === name ||
    button.textContent?.trim() === name
  );
  return expectDefined(found, `the crop toolbar's ${name}`);
}

/**
 * The middle of an element on screen.
 */
function middleOf(element: Element): { x: number; y: number } {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/**
 * Drags an element of crop mode by `dx`, `dy` pixels with the mouse, in steps.
 */
async function dragBy(
  element: HTMLElement,
  dx: number,
  dy: number,
  shiftKey = false,
): Promise<void> {
  const from = middleOf(element);
  const pointer = (type: string, x: number, y: number, buttons: number) =>
    element.dispatchEvent(
      new PointerEvent(type, {
        clientX: x,
        clientY: y,
        button: 0,
        buttons,
        shiftKey,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  // Press on the element, move a quarter of the way at a time over a frame each, then let go.
  pointer("pointerdown", from.x, from.y, 1);
  for (let step = 1; step <= 4; step++) {
    pointer(
      "pointermove",
      from.x + (dx * step) / 4,
      from.y + (dy * step) / 4,
      1,
    );
    await animationFrames(1);
  }
  pointer("pointerup", from.x + dx, from.y + dy, 0);
  await animationFrames(2);
}

/**
 * Opens crop mode on `id` with a double click, and waits for its handles.
 */
async function openWithDoubleClick(
  state: HarnessState,
  id: string,
): Promise<void> {
  const block = expectDefined(state.block(id), id);
  const middle = boardToScreen(state.camera(), {
    x: block.x + block.w / 2,
    y: block.y + block.h / 2,
  });
  await doubleClickOnCanvas(state.canvas, middle);
  await waitUntil(() => cropMode() !== null, "crop mode");
  await animationFrames(2);
}

/**
 * A double click opens crop mode; the right handle 100 pixels left and Enter crop the image as one
 * change, its right quarter gone; Ctrl+Z shows the whole picture again.
 */
export async function cropWithHandle(): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.block("image-alt"), "the image");
  await openWithDoubleClick(state, "image-alt");
  expectEqual(
    document.querySelectorAll("[data-crop-handle]").length,
    8,
    "eight handles",
  );
  expectTrue(
    document.querySelector("[data-crop-toolbar]") !== null,
    "the crop toolbar",
  );
  const handle = cropHandle("e").getBoundingClientRect();
  expectEqual(Math.round(handle.width), 10, "10 pixels square");
  // Crop 100 screen pixels off the right edge, which is 100 over the zoom in board units.
  const zoom = state.camera().zoom;
  const from = state.log().length;
  await dragBy(cropHandle("e"), -100, 0);
  await pressKey("Enter");
  await waitUntil(
    () => state.block("image-alt")?.image?.crop !== undefined,
    "the crop kept",
  );
  expectEqual(cropMode(), null, "crop mode ended");
  expectSameList(runsSince(state, from), ["board.image.crop"], "one change");
  const after = expectDefined(state.block("image-alt"), "the image");
  expectNear(after.w, before.w - 100 / zoom, 1, "100 pixels narrower");
  expectEqual(after.x, before.x, "its left edge still");
  expectNear(
    after.image?.crop?.w ?? 0,
    1 - 100 / zoom / before.w,
    0.01,
    "the part kept",
  );
  expectEqual(
    after.image?.asset,
    before.image?.asset,
    "the same picture, never changed",
  );
  expectSameList(state.selection(), ["image-alt"], "selected again");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("image-alt")?.image?.crop === undefined,
    "undone",
  );
  expectEqual(state.block("image-alt")?.w, before.w, "the whole picture again");
}

/**
 * The toolbar's Crop opens crop mode; a drag then Escape leaves the image as it was.
 */
export async function escapeLeavesCrop(): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.block("image-alt"), "the image");
  await selectAndSeeToolbar(state, "image-alt");
  toolbarControl("picture.crop").click();
  await waitUntil(() => cropMode() !== null, "crop mode");
  const from = state.log().length;
  await dragBy(cropHandle("nw"), 80, 60);
  await pressKey("Escape");
  await waitUntil(() => cropMode() === null, "crop mode ended");
  expectSameList(runsSince(state, from), [], "no change");
  expectEqual(state.block("image-alt")?.image?.crop, undefined, "no crop");
  expectEqual(state.block("image-alt")?.w, before.w, "its size as it was");
}

/**
 * 1:1 then Done keeps the largest square in the middle of the picture.
 */
export async function squarePreset(): Promise<void> {
  const state = await settledHarness();
  await openWithDoubleClick(state, "image-alt");
  cropButton("1:1").click();
  await animationFrames(2);
  expectEqual(cropButton("1:1").getAttribute("aria-pressed"), "true", "1:1 on");
  cropButton("Done").click();
  await waitUntil(
    () => state.block("image-alt")?.image?.crop !== undefined,
    "the crop kept",
  );
  const after = expectDefined(state.block("image-alt"), "the image");
  expectNear(after.w, after.h, 1, "square");
  expectNear(after.image?.crop?.x ?? 0, 0.125, 0.001, "in the middle");
}

/**
 * A ratio preset then Done keeps the largest crop of that shape in the middle of the picture, drawn
 * as a rectangle (#1896): the block takes the preset's ratio, the crop is centered, and its outline
 * is the rectangle's.
 */
export async function ratioPreset(
  label: string,
  ratio: number,
  id = "image-alt",
): Promise<void> {
  const state = await settledHarness();
  await openWithDoubleClick(state, id);
  cropButton(label).click();
  await animationFrames(2);
  expectEqual(
    cropButton(label).getAttribute("aria-pressed"),
    "true",
    `${label} on`,
  );
  cropButton("Done").click();
  await waitUntil(
    () => state.block(id)?.image?.crop !== undefined,
    "the crop kept",
  );
  const after = expectDefined(state.block(id), "the image");
  expectNear(after.w / after.h, ratio, 0.01, `${label} shaped`);
  const crop = expectDefined(after.image?.crop, "the crop");
  expectNear(crop.x * 2 + crop.w, 1, 0.001, "centered across");
  expectNear(crop.y * 2 + crop.h, 1, 0.001, "centered down");
  expectEqual(crop.shape, undefined, "a rectangle, not a circle");
}

/**
 * Original then Done keeps the whole picture in its own proportions: the part kept holds the
 * picture's ratio, and nothing is cropped away (#1896).
 */
export async function originalPreset(): Promise<void> {
  const state = await settledHarness();
  const id = "image-alt";
  const before = expectDefined(state.block(id), "the image");
  await openWithDoubleClick(state, id);
  cropButton("Original").click();
  await animationFrames(2);
  expectEqual(
    cropButton("Original").getAttribute("aria-pressed"),
    "true",
    "Original on",
  );
  cropButton("Done").click();
  await waitUntil(() => cropMode() === null, "crop mode ended");
  const after = expectDefined(state.block(id), "the image");
  expectNear(
    after.w / after.h,
    before.w / before.h,
    0.01,
    "the picture's own proportions",
  );
  const crop = after.image?.crop;
  expectNear(crop?.w ?? 1, 1, 0.001, "the whole width kept");
  expectNear(crop?.h ?? 1, 1, 0.001, "the whole height kept");
}
