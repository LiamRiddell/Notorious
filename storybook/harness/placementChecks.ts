/// <reference lib="dom" />
/**
 * @module
 * Where a block a play just added sits (#1114): whole inside the canvas, clear of the board's
 * chrome (the rail first of all) and clear of the blocks that were already there, so the story's
 * picture shows the new block in full. A block drawn half under the rail, or across the edge of
 * the window, or over another block, fails the play.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectTrue } from "./assertions.ts";
import { chromeRects } from "./emptyPoint.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Whether two rectangles share any area.
 */
function shareArea(
  first: { x: number; y: number; w: number; h: number },
  second: { x: number; y: number; w: number; h: number },
): boolean {
  return first.x < second.x + second.w && second.x < first.x + first.w &&
    first.y < second.y + second.h && second.y < first.y + first.h;
}

/**
 * Checks block `id` is drawn whole inside the canvas and clear of the chrome floating over it, so
 * the story's picture shows it in full.
 */
export function expectInView(state: HarnessState, id: string, what: string): void {
  const bounds = expectDefined(state.blockBounds(id), `${what}: the block on screen`);
  const canvas = { w: state.canvas.clientWidth, h: state.canvas.clientHeight };
  const box = `x ${Math.round(bounds.x)}, y ${Math.round(bounds.y)}, ${Math.round(bounds.w)} by ${
    Math.round(bounds.h)
  } in ${canvas.w} by ${canvas.h}`;
  expectTrue(
    bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.w <= canvas.w &&
      bounds.y + bounds.h <= canvas.h,
    `${what}: the block lies inside the canvas (${box})`,
  );
  for (const chrome of chromeRects(state.canvas)) {
    expectTrue(!shareArea(bounds, chrome), `${what}: the block clear of the chrome (${box})`);
  }
}

/**
 * Checks block `id`, added to the board, is in view (`expectInView`) and clear of every other
 * block, a frame excepted, since a frame holds what is added in it.
 */
export function expectAddedInView(state: HarnessState, id: string, what: string): void {
  expectInView(state, id, what);
  const bounds = expectDefined(state.blockBounds(id), `${what}: the block on screen`);
  for (const other of state.blocks()) {
    if (other.id === id || blockDefinition(other.kind)?.canContain === true) continue;
    const there = state.blockBounds(other.id);
    expectTrue(
      there === undefined || !shareArea(bounds, there),
      `${what}: the block clear of ${other.id}`,
    );
  }
}

/**
 * The one block on the board that `before` did not hold, checked to be in view (`expectAddedInView`).
 */
export function newBlockInView(
  state: HarnessState,
  before: ReadonlySet<string>,
  what: string,
): ReturnType<HarnessState["blocks"]>[number] {
  const added = expectDefined(state.blocks().find((block) => !before.has(block.id)), what);
  expectAddedInView(state, added.id, what);
  return added;
}
