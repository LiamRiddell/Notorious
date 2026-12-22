/// <reference lib="dom" />
/**
 * @module
 * Where a play presses a block to select it. A card is taken by a click on its middle; a frame is
 * not, since the inside of a frame is the board's (S1, #2279), so a frame is taken by its name,
 * above its top left corner.
 */
import { drawingOf, type Point, rulesOf } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined } from "./assertions.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * A point on a frame's name, above its top left corner, on the canvas.
 */
export function frameNamePoint(state: HarnessState, frame: string): Point {
  const bounds = expectDefined(
    state.blockBounds(frame),
    `${frame}'s bounds on screen`,
  );
  return { x: bounds.x + 24, y: bounds.y - 12 };
}

/**
 * The point a click selects block `id` at: the name of a kind that holds other blocks, as a frame
 * does, any other block's middle. The kind says so through its rules (`canContain`), so no kind
 * is named here.
 */
export function pressPointOf(state: HarnessState, id: string): Point {
  const block = expectDefined(state.block(id), `the block ${id}`);
  if (rulesOf(blockDefinition(block.kind), drawingOf(block.kind)).canContain) {
    return frameNamePoint(state, id);
  }
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}
