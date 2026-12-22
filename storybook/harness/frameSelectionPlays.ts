/// <reference lib="dom" />
/**
 * @module
 * Play steps for selecting a frame (#174), on the two frames board (fixtures.ts, `framesBoard`):
 * a click on a frame's name or border selects it and a drag there moves it; the empty inside of
 * a frame holding blocks is board, so a click there takes nothing and a drag draws a marquee that
 * takes the stickies it touches and never the frame; a frame holding nothing is selected by a
 * click anywhere in it; a selected frame moves when its inside is dragged; and the border takes
 * a press within 6 screen pixels at 25%, 100% and 400%.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { nameOf } from "./selectionPlays.ts";

/**
 * A point of the board on the canvas.
 */
function onCanvas(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * Clears the selection with Escape, so each step starts from nothing selected.
 */
async function clearSelection(state: HarnessState): Promise<void> {
  await pressKey("Escape");
  expectSameList(state.selection(), [], "the selection after Escape");
}

/**
 * A click on a frame's name selects it; a click on the empty inside of a frame takes nothing, as
 * in the reference whiteboard, whether it holds stickies or nothing (S1, #2279).
 */
export async function frameTakenByItsNameNotItsInside(): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, nameOf(state, "frame-sprint"));
  expectSameList(
    state.selection(),
    ["frame-sprint"],
    "a click on the frame's name",
  );
  // Room between the stickies, well inside the border.
  await clickOnCanvas(state.canvas, onCanvas(state, { x: 300, y: 450 }));
  expectSameList(
    state.selection(),
    [],
    "a click on the empty inside of a frame with stickies",
  );
  await clickOnCanvas(state.canvas, onCanvas(state, { x: 1250, y: 200 }));
  expectSameList(
    state.selection(),
    [],
    "a click inside the frame holding nothing",
  );
  await clearSelection(state);
}

/**
 * A drag that starts on the empty inside of an unselected frame draws a marquee: it takes the
 * stickies it touches and leaves the frame alone, unmoved.
 */
export async function marqueeInsideAFrame(): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.block("frame-sprint"), "the frame");
  await dragOnCanvas(
    state.canvas,
    onCanvas(state, { x: 40, y: 40 }),
    onCanvas(state, { x: 450, y: 200 }),
  );
  expectSameList(
    [...state.selection()].sort(),
    ["sticky-one", "sticky-two"],
    "the marquee's selection",
  );
  const after = expectDefined(state.block("frame-sprint"), "the frame");
  expectSameList(
    [after.x, after.y],
    [before.x, before.y],
    "the frame where it was",
  );
  await clearSelection(state);
}

/**
 * Selected, a frame moves when its empty inside is dragged, with everything it holds; a drag
 * from an unselected frame's name moves it too.
 */
export async function selectedFrameDragsByItsInside(): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, nameOf(state, "frame-sprint"));
  const before = expectDefined(state.block("frame-sprint"), "the frame");
  const sticky = expectDefined(state.block("sticky-one"), "a sticky in it");
  const from = onCanvas(state, { x: 300, y: 450 });
  await dragOnCanvas(state.canvas, from, { x: from.x + 40, y: from.y + 30 }, {
    ctrlKey: true,
  });
  // The frame and the sticky it holds moved by the same step.
  const after = expectDefined(
    state.block("frame-sprint"),
    "the frame after the drag",
  );
  const carried = expectDefined(
    state.block("sticky-one"),
    "the sticky after the drag",
  );
  expectTrue(
    after.x > before.x && after.y > before.y,
    "the frame moved by its inside",
  );
  expectSameList(
    [carried.x - sticky.x, carried.y - sticky.y],
    [after.x - before.x, after.y - before.y],
    "the sticky carried with it",
  );
  await clearSelection(state);
  const name = nameOf(state, "frame-sprint");
  await dragOnCanvas(state.canvas, name, { x: name.x + 30, y: name.y }, {
    ctrlKey: true,
  });
  const byName = expectDefined(
    state.block("frame-sprint"),
    "the frame after a drag by its name",
  );
  expectTrue(byName.x > after.x, "the frame moved by its name");
  await clearSelection(state);
}

/**
 * At 25%, 100% and 400% a click 3 screen pixels inside the frame's left border selects it, and
 * one 12 pixels inside, on its empty inside, does not.
 */
export async function borderTakesTheFrameAtEveryZoom(): Promise<void> {
  const state = await settledHarness();
  const frame = expectDefined(state.block("frame-sprint"), "the frame");
  for (const zoom of [0.25, 1, 4]) {
    // The frame's left border, halfway down past the stickies, 200 pixels from the canvas's left.
    const y = frame.y + 250;
    state.setCamera({
      x: frame.x - 200 / zoom,
      y: y - state.canvas.clientHeight / 2 / zoom,
      zoom,
    });
    await animationFrames(3);
    const edge = onCanvas(state, { x: frame.x, y });
    await clickOnCanvas(state.canvas, { x: edge.x + 3, y: edge.y });
    expectSameList(
      state.selection(),
      ["frame-sprint"],
      `a click on the border at ${zoom}`,
    );
    await clearSelection(state);
    await clickOnCanvas(state.canvas, { x: edge.x + 12, y: edge.y });
    expectSameList(
      state.selection(),
      [],
      `a click just inside the border at ${zoom}`,
    );
  }
}
