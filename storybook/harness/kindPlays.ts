/// <reference lib="dom" />
/**
 * @module
 * Play steps that check each kind's own rules through real gestures: the handles a selected
 * block offers come from its kind's resize rule (a note and a sticky set only their width, a
 * frame any size), and panning a large board reads no kind's drawing. Each reads the rules from
 * the same modules the scene resolves them from, so the stories prove the scene follows them.
 */
import {
  cursorFor,
  drawingOf,
  EDGE_ZONE,
  type Handle,
  handlesFor,
  offeredHandle,
  type Point,
  rulesOf,
} from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { drawingCounts, resetDrawingCounts } from "./countedDrawings.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas, hoverOnCanvas } from "./gestures.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import type { HarnessState } from "./harnessState.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList } from "./editSteps.ts";
import { pressPointOf } from "./pressPoints.ts";

/**
 * How far a handle is dragged outward to show it resizes, in screen pixels.
 */
const HANDLE_PULL = 24;

/**
 * The direction a handle moves its side or corner outward.
 */
function outward(handle: Handle): Point {
  return {
    x: handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0,
    y: handle.startsWith("n") ? -1 : handle.startsWith("s") ? 1 : 0,
  };
}

/**
 * Selects a block with a click on its middle, or on its name for a frame, whose inside is the
 * board's (S1).
 */
async function selectAlone(state: HarnessState, id: string): Promise<void> {
  await clickOnCanvas(state.canvas, pressPointOf(state, id));
  await waitForList(
    () => state.selection(),
    [id],
    `the selection after clicking ${id}`,
  );
}

/**
 * The names of the handles the overlay drew last, sorted.
 */
function drawnHandles(state: HarnessState): Handle[] {
  return (state.overlay()?.handles ?? []).map((entry) => entry.handle).sort();
}

/**
 * The resize rule of a kind and the handles it offers one block selected alone: its corners alone
 * where the kind says so (rule R1), else every handle the rule has.
 */
function offeredFor(
  kind: string,
): { rule: ReturnType<typeof rulesOf>["resize"]; handles: Handle[] } {
  const rules = rulesOf(blockDefinition(kind), drawingOf(kind));
  return {
    rule: rules.resize,
    handles: [...handlesFor(rules.resize, rules.cornersOnly === true)],
  };
}

/**
 * Selects the block alone and checks the scene draws the handles its kind offers, each on the
 * line the scene drew (an outset kind's sit outside the block, ADR-0418), and that hovering one
 * shows the cursor of the handle the rule takes there: the handles come from the overlay, never
 * from the block's own bounds.
 */
export async function selectedBlockShowsItsHandles(id: string): Promise<void> {
  const state = await settledHarness();
  const kind = expectDefined(state.block(id), `the block ${id}`).kind;
  const { rule, handles } = offeredFor(kind);
  await selectAlone(state, id);
  expectSameList(
    drawnHandles(state),
    [...handles].sort(),
    `the handles drawn for a ${kind}`,
  );
  for (const handle of drawnHandles(state)) {
    await hoverOnCanvas(state.canvas, handleOnScreen(state, handle));
    const taken = offeredHandle(rule, handle);
    const expected = taken === undefined ? "no resize" : cursorFor(taken);
    const cursor = state.canvas.style.cursor;
    const shown = taken === undefined ? !cursor.endsWith("-resize") : cursor === expected;
    expectTrue(
      shown,
      `the ${handle} handle of a ${kind} to show ${expected}, not ${cursor}`,
    );
  }
}

/**
 * Zooms the board out to seven tenths of its zoom about the middle of the canvas, so a block that
 * fills the canvas has room round it for a handle to be pulled outward without reaching the band
 * along the edge that scrolls the board.
 */
async function makeRoomAround(state: HarnessState): Promise<void> {
  const camera = state.camera();
  const zoom = camera.zoom * 0.7;
  const { clientWidth, clientHeight } = state.canvas;
  const middle = {
    x: camera.x + clientWidth / 2 / camera.zoom,
    y: camera.y + clientHeight / 2 / camera.zoom,
  };
  state.setCamera({
    x: middle.x - clientWidth / 2 / zoom,
    y: middle.y - clientHeight / 2 / zoom,
    zoom,
  });
  await animationFrames(3);
}

/**
 * Presses each handle the scene drew for a block's kind and drags it outward, checking the fake
 * board ran a resize that made the block larger along that handle's sides.
 */
export async function eachOfferedHandleResizes(id: string): Promise<void> {
  const state = await settledHarness();
  const kind = expectDefined(state.block(id), `the block ${id}`).kind;
  const { rule } = offeredFor(kind);
  await makeRoomAround(state);
  await selectAlone(state, id);
  const handles = drawnHandles(state);
  for (const handle of handles) {
    await selectAlone(state, id);
    const before = expectDefined(
      state.block(id),
      `${id} before the ${handle} handle`,
    );
    const from = handleOnScreen(state, handle);
    const direction = outward(handle);
    // The pull stops short of the band along the board's edge that scrolls the board for as
    // long as the pointer stays in it, so the play ends in the same place on every run (#1386).
    const to = insideEdgeBand(state.canvas, {
      x: from.x + direction.x * HANDLE_PULL,
      y: from.y + direction.y * HANDLE_PULL,
    });
    // Ctrl turns snapping off, so the side follows the pointer exactly.
    await dragOnCanvas(state.canvas, from, to, { ctrlKey: true });
    const after = expectDefined(
      state.block(id),
      `${id} after the ${handle} handle`,
    );
    const wider = direction.x === 0 || after.w > before.w;
    const taller = direction.y === 0 || rule === "width-reflow" ||
      after.h > before.h;
    expectTrue(
      wider && taller,
      `the ${handle} handle to resize the ${kind} from ${before.w}`,
    );
  }
}

/**
 * `point` kept out of the band along the canvas's edge where a held pointer scrolls the board.
 */
export function insideEdgeBand(canvas: HTMLCanvasElement, point: Point): Point {
  const margin = EDGE_ZONE + 1;
  return {
    x: Math.min(Math.max(point.x, margin), canvas.clientWidth - margin),
    y: Math.min(Math.max(point.y, margin), canvas.clientHeight - margin),
  };
}

/**
 * Pans the board with the middle button for 100 frames and checks the scene drew no shape,
 * read no text look and looked up no kind on the way: everything per kind is resolved once.
 */
export async function panReadsNoDrawing(): Promise<void> {
  const state = await settledHarness();
  // Let every block be drawn first; a pan should then cost nothing per block.
  await animationFrames(30);
  resetDrawingCounts();
  const from = {
    x: state.canvas.clientWidth / 2,
    y: state.canvas.clientHeight / 2,
  };
  const to = { x: from.x + 160, y: from.y + 90 };
  await dragOnCanvas(state.canvas, from, to, { button: 1, steps: 100 });
  const counts = drawingCounts();
  expectSameList(
    [counts.lookups, counts.shapes, counts.looks],
    [0, 0, 0],
    "kind lookups, shapes drawn and text looks read while panning",
  );
}
