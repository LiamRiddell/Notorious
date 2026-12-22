/// <reference lib="dom" />
/**
 * @module
 * Play steps for drawing a block at the dragged size (#58): the frame tool picked from the rail,
 * a drag on the empty board, and the board holding one new frame of the size dragged; with
 * Shift, a square. The shape tool draws the same way once the rail offers it (#63). And a preset
 * picked from the Frame flyout (#86): a click places a frame of its size from the pointer.
 */
import { FRAME } from "@notorious/model/blocks";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectNear } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { dragOnCanvas } from "./gestures.ts";
import { clickOnCanvas } from "./gestures.ts";
import { openFlyout, railButton, railReady } from "./railPlays.ts";
import { expectAddedInView } from "./placementChecks.ts";

/**
 * Picks the frame tool on the rail, drags `distance` screen pixels from an empty point with Ctrl
 * held (so nothing snaps) and Shift as asked, and checks the board holds one new frame of the
 * size dragged at the zoom, selected, with the tool back on Select.
 */
async function drawsAFrame(
  distance: { readonly x: number; readonly y: number },
  shift: boolean,
  expected: { readonly w: number; readonly h: number },
): Promise<void> {
  const state = await settledHarness();
  await railReady();
  railButton("frame").click();
  await waitUntil(
    () => useBoardStore.getState().tool === FRAME.kind,
    "the frame tool",
  );
  const before = new Set(state.blocks().map((block) => block.id));
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  const to = { x: from.x + distance.x, y: from.y + distance.y };
  // Drag out the frame from an empty point, with Ctrl held so nothing snaps.
  await dragOnCanvas(state.canvas, from, to, {
    ctrlKey: true,
    shiftKey: shift,
  });
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    "the drawn frame",
  );
  // Exactly one block was added, and it is a frame in view.
  const added = state.blocks().filter((block) => !before.has(block.id));
  expectEqual(added.length, 1, "blocks added by one drag");
  const frame = expectDefined(added[0], "the drawn frame");
  expectEqual(frame.kind, FRAME.kind, "the kind drawn");
  expectAddedInView(state, frame.id, "the drawn frame");
  // Its size is the dragged screen distance divided by the zoom.
  const zoom = state.camera().zoom;
  expectNear(frame.w, expected.w / zoom, 1, "the drawn frame's width");
  expectNear(frame.h, expected.h / zoom, 1, "the drawn frame's height");
  expectEqual(
    state.selection().join(","),
    frame.id,
    "the drawn frame selected",
  );
  expectEqual(
    useBoardStore.getState().tool,
    "select",
    "the tool after drawing",
  );
}

/**
 * Draws a frame 200 by 100 pixels.
 */
export async function drawAFrame(): Promise<void> {
  await drawsAFrame({ x: 200, y: 100 }, false, { w: 200, h: 100 });
}

/**
 * Draws a frame 200 by 100 pixels with Shift held, which makes it a square of the longer side.
 */
export async function drawASquareFrame(): Promise<void> {
  await drawsAFrame({ x: 200, y: 100 }, true, { w: 200, h: 200 });
}

/**
 * Opens the Frame flyout from its slot, checks its ten tiles, picks the tile `choice`, clicks the
 * empty board, and checks the board holds one new frame of `size` with its top left corner at the
 * click and `preset` stored, selected, with the tool back on Select (#86, #1893).
 */
async function placesFromFlyout(
  choice: string,
  preset: string,
  size: string,
): Promise<void> {
  const state = await settledHarness();
  await railReady();
  railButton("frame").click();
  await waitUntil(() => openFlyout() !== null, "the Frame flyout");
  const menu = expectDefined(openFlyout() ?? undefined, "the Frame flyout");
  const tiles = [...menu.querySelectorAll<HTMLElement>("[data-flyout-item]")];
  expectEqual(
    tiles.map((tile) => tile.dataset["id"]).join(","),
    "custom,a4,letter,ratio_16_9,ratio_4_3,ratio_1_1,mobile,tablet,desktop,slide",
    "the presets in the reference whiteboard's order, then Slide",
  );
  // The tile picks the frame tool with it, and the flyout closes.
  const tile = expectDefined(
    tiles.find((one) => one.dataset["id"] === choice),
    `the ${choice} tile`,
  );
  tile.click();
  await waitUntil(
    () => useBoardStore.getState().railChoices["frame"] === choice,
    `${choice} kept as the frame tool's choice`,
  );
  const before = new Set(state.blocks().map((block) => block.id));
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  // Read before the click: the view may move afterwards to show the new frame's name.
  const camera = state.camera();
  const clicked = {
    x: camera.x + at.x / camera.zoom,
    y: camera.y + at.y / camera.zoom,
  };
  await clickOnCanvas(state.canvas, at);
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    `the ${choice} frame`,
  );
  const frame = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    `the ${choice} frame`,
  );
  expectEqual(frame.kind, FRAME.kind, "the kind placed");
  expectEqual(`${frame.w}x${frame.h}`, size, "the size placed");
  expectEqual(frame.preset, preset, "the preset stored");
  // Its top left corner is at the click on the board, or the grid line nearest it.
  expectNear(frame.x, clicked.x, 24, "the frame's left edge at the click");
  expectNear(frame.y, clicked.y, 24, "the frame's top edge at the click");
  expectEqual(state.selection().join(","), frame.id, `the ${choice} frame selected`);
  expectEqual(
    useBoardStore.getState().tool,
    "select",
    "the tool after placing",
  );
}

/**
 * Picks A4 from the Frame flyout: a click places a 794 by 1123 frame with its preset stored (#86).
 */
export function placeAnA4Frame(): Promise<void> {
  return placesFromFlyout("a4", "a4", "794x1123");
}

/**
 * Picks Slide, the flyout's last tile: a click places a 16:9 frame 1920 by 1080 with the
 * `ratio_16_9` preset stored, so it joins the presentation order as every frame does (#1893).
 */
export function placeASlideFrame(): Promise<void> {
  return placesFromFlyout("slide", "ratio_16_9", "1920x1080");
}
