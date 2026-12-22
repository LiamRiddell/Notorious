/// <reference lib="dom" />
/**
 * @module
 * Selecting with the lasso (#169, ADR-0140), on the sticky colors board: the Lasso tool picked as
 * the Pen flyout picks it, a loop drawn round the plain stickies a and b selects exactly those two
 * and leaves c, and the loop is drawn dashed while it grows. A loop through b's corner takes only
 * a. The lasso stays for the next loop, and Escape goes back to Select keeping the selection.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pathBetween, pointerStep, pressKey } from "./gestures.ts";
import type { Point, Rect } from "@notorious/canvas";
import type { HarnessState } from "./harnessState.ts";

/**
 * How far outside the blocks a loop runs, in canvas pixels.
 */
const ROOM = 14;

/**
 * Draws a loop with the main button through `corners`, in steps along each side, then back to
 * the first, and lets go there. `onLoop` is called with the button still down after the last
 * move, so a play can see the loop drawn.
 */
async function drawLoop(
  canvas: Element,
  corners: readonly Point[],
  onLoop: () => void = () => {},
): Promise<void> {
  const first = expectDefined(corners[0], "the loop's first corner");
  pointerStep(canvas, "pointerdown", first);
  let from = first;
  for (const corner of [...corners.slice(1), first]) {
    for (const point of pathBetween(from, corner, 12)) {
      pointerStep(canvas, "pointermove", point);
    }
    from = corner;
    await animationFrames(1);
  }
  onLoop();
  pointerStep(canvas, "pointerup", first);
  await animationFrames(2);
}

/**
 * The corners of `rect` pushed ROOM pixels outward.
 */
function around(rect: Rect): Point[] {
  const left = rect.x - ROOM;
  const top = rect.y - ROOM;
  const right = rect.x + rect.w + ROOM;
  const bottom = rect.y + rect.h + ROOM;
  return [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, {
    x: left,
    y: bottom,
  }];
}

/**
 * Where a block is drawn on the canvas, failing the play when it is not.
 */
function boundsOf(state: HarnessState, id: string): Rect {
  return expectDefined(state.blockBounds(id), `${id} on screen`);
}

/**
 * A loop round a and b selects them and leaves c; one through b's corner takes only a.
 */
export async function lassoTwoStickies(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ x: -100, y: -100, zoom: 0.8 });
  await animationFrames(2);
  state.run("app.tool.set", { tool: "lasso", variant: "lasso" });
  await waitUntil(() => state.tool() === "lasso", "the lasso picked");
  const first = boundsOf(state, "sticky-a");
  const second = boundsOf(state, "sticky-b");
  const both = {
    x: first.x,
    y: first.y,
    w: second.x + second.w - first.x,
    h: Math.max(first.h, second.h),
  };
  let drawn = 0;
  await drawLoop(state.canvas, around(both), () => {
    drawn = state.overlay()?.lasso?.length ?? 0;
  });
  expectTrue(drawn > 4, `the loop drawn while it grows, ${drawn} points`);
  await waitUntil(
    () => state.selection().length === 2,
    "two stickies selected",
  );
  expectSameList(
    [...state.selection()].sort(),
    ["sticky-a", "sticky-b"],
    "the selection",
  );
  expectEqual(state.overlay()?.lasso, undefined, "the loop once let go");
  expectEqual(state.tool(), "lasso", "the lasso stays for the next loop");
  // A loop whose right side runs through the middle of b takes a alone.
  const half = {
    x: first.x,
    y: first.y,
    w: second.x + second.w / 2 - first.x - ROOM,
    h: first.h,
  };
  await drawLoop(state.canvas, around(half));
  await waitUntil(() => state.selection().length === 1, "one sticky selected");
  expectSameList(
    state.selection(),
    ["sticky-a"],
    "the selection through b's corner",
  );
  // Escape goes back to Select and keeps the selection.
  await pressKey("Escape");
  await waitUntil(() => state.tool() === "select", "back to Select");
  expectSameList(state.selection(), ["sticky-a"], "the selection after Escape");
}
