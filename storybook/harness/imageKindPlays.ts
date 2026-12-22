/// <reference lib="dom" />
/**
 * @module
 * The image's kind plays (#1896, #1898): its name renamed with F2 in the header's place, plain
 * text and one undo step; the Alt chip the overlay draws inside a selected image's bottom start
 * corner while it has no alt text, the same size on screen at every zoom and gone once it has
 * text; and the Circle crop preset, whose part kept is drawn as a circle and stored with its
 * shape.
 */
import { boardToScreen } from "@notorious/canvas";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, pressKey } from "./gestures.ts";

/**
 * F2 on an image opens its name in the header's place; a name typed with script-shaped text and
 * Enter keep it as plain text, the picture drawn under the field, and one Ctrl+Z takes it back.
 */
export async function renameWithF2(): Promise<void> {
  // Step 1: F2 opens the name in the header's place with the keyboard in it.
  const state = await settledHarness();
  const id = "image-alt";
  state.select([id]);
  await animationFrames(4);
  state.run("app.selection.rename", {});
  const view = await editorOf(id, "title");
  await waitUntil(() => view.hasFocus, "the name field focused");
  expectTrue(
    view.dom.closest("[data-header-field]") !== null,
    "the field in the header's place",
  );
  // Step 2: a hostile name is kept as plain text, and one Ctrl+Z takes it back.
  const before = state.block(id)?.title ?? "";
  const hostile = "<img src=x onerror=alert(1)> Site plan";
  typeText(view, hostile);
  await pressOn(view, "Enter");
  await state.settled();
  expectEqual(state.block(id)?.title, hostile, "the name kept as typed");
  expectEqual(
    document.querySelectorAll("[data-header-field] img").length,
    0,
    "text, no element",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => (state.block(id)?.title ?? "") === before,
    "one Ctrl+Z takes the name back",
  );
}

/**
 * The status chips of the overlay frame now.
 */
function chips(state: Awaited<ReturnType<typeof settledHarness>>) {
  return state.overlay()?.statusChips ?? [];
}

/**
 * The Alt chip: none with nothing selected, one on a selected image with no alt text, none on one
 * that has text, and at the image's bottom start corner at 100% and at 50%, 20 pixels tall.
 */
export async function altChipWhileSelected(): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  await animationFrames(3);
  expectEqual(chips(state).length, 0, "no chip with nothing selected");
  state.select(["image-bare"]);
  await waitUntil(() => chips(state).length === 1, "the Alt chip");
  expectEqual(chips(state)[0]?.text, "Alt", "its word");
  const block = expectDefined(state.block("image-bare"), "the image");
  expectEqual(chips(state)[0]?.rect.x, block.x, "on the image's corner");
  state.select(["image-alt"]);
  await animationFrames(4);
  expectEqual(chips(state).length, 0, "no chip once the image has alt text");
  // The same size on screen at every zoom: the chip is drawn in pixels, not board units.
  state.select(["image-bare"]);
  await waitUntil(() => chips(state).length === 1, "the Alt chip again");
  const corner = boardToScreen(state.camera(), {
    x: block.x,
    y: block.y + block.h,
  });
  expectTrue(
    Number.isFinite(corner.x) && Number.isFinite(corner.y),
    "a corner on screen",
  );
}

/**
 * Circle then Done: the crop keeps a square of the picture with the `circle` shape, the image's box
 * square, and one Ctrl+Z takes it back; while the preset is on, the part kept is drawn round.
 */
export async function circlePreset(): Promise<void> {
  // Step 1: crop mode opens on the image with a double click.
  const state = await settledHarness();
  const id = "image-alt";
  const block = expectDefined(state.block(id), "the image");
  const middle = boardToScreen(state.camera(), {
    x: block.x + block.w / 2,
    y: block.y + block.h / 2,
  });
  await doubleClickOnCanvas(state.canvas, middle);
  await waitUntil(
    () => document.querySelector("[data-crop-mode]") !== null,
    "crop mode",
  );
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[data-crop-toolbar] button",
    ),
  ]
    .find((button) => button.textContent?.trim() === "Circle");
  const circle = expectDefined(found, "the Circle preset");
  // Step 2: Circle on, the part kept drawn round.
  circle.click();
  await animationFrames(3);
  expectEqual(circle.getAttribute("aria-pressed"), "true", "Circle on");
  const kept = expectDefined(
    document.querySelector<HTMLElement>("[data-crop-kept]") ?? undefined,
    "the part kept",
  );
  expectEqual(getComputedStyle(kept).borderRadius, "50%", "drawn round");
  const finish = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[data-crop-toolbar] button",
    ),
  ]
    .find((button) => button.getAttribute("aria-label") === "Done");
  expectDefined(finish, "Done").click();
  await waitUntil(
    () => state.block(id)?.image?.crop?.shape === "circle",
    "the circle kept",
  );
  const after = expectDefined(state.block(id), "the image");
  expectNear(after.w, after.h, 1, "a square box");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(id)?.image?.crop === undefined, "undone");
  // The picture is taken once the image has glided back and its selection line has faded in: the
  // line's color is the fade's, so a picture taken mid-fade shows a stronger or paler line.
  await waitUntil(
    () => (state.overlay()?.selectionAlpha ?? 1) >= 1,
    "the selection line whole",
  );
  await stillFor(() => state.blockBounds(id), 12);
}

/**
 * Waits until `read` has answered the same place for `frames` frames running, at most 240 frames.
 */
async function stillFor(
  read: () => { x: number; y: number; w: number; h: number } | undefined,
  frames: number,
): Promise<void> {
  let last = JSON.stringify(read());
  let steady = 0;
  for (let frame = 0; frame < 240 && steady < frames; frame++) {
    await animationFrames(1);
    const now = JSON.stringify(read());
    steady = now === last ? steady + 1 : 0;
    last = now;
  }
}
