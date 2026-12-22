/**
 * @module
 * What the board's own drawing gives a block at the middle level, for the harness's state (#1838):
 * the text look, where the lines of its body are placed and the lift it casts, all in board units
 * from the block's own corner. A story holds each to what the kit's card draws above 35%
 * (`bodyAnatomy.ts`, `bodyPairPlays.ts`).
 */
import {
  type BoardScene,
  drawingOf,
  type LineLayout,
  lineLayout,
  type PaperLift,
  type TextLook,
} from "@notorious/canvas";

/**
 * The text look the drawing of block `id` gives it in the scene's theme, or null for a block not
 * there.
 */
export function middleLookOf(scene: BoardScene, id: string): TextLook | null {
  const block = scene.block(id);
  return block === undefined ? null : drawingOf(block.kind).textLook(block, scene.theme);
}

/**
 * Where the board places the lines of block `id`'s body (`lineLayout`, the function the drawing
 * calls), or null for a block not there or one whose look has no body.
 */
export function middleLayoutOf(scene: BoardScene, id: string): LineLayout | null {
  const block = scene.block(id);
  const look = middleLookOf(scene, id);
  if (block === undefined || look === null || look.body === null) return null;
  return lineLayout(block, [], look, look.body, scene.theme);
}

/**
 * The lift the drawing of block `id` casts under it in the scene's theme, or null for a block that
 * casts none or is not there.
 */
export function middleLiftOf(scene: BoardScene, id: string): PaperLift | null {
  const block = scene.block(id);
  return block === undefined ? null : drawingOf(block.kind).lift?.(block, scene.theme) ?? null;
}
