/**
 * @module
 * Whether a patch changes the shape of the board: a block added, removed, moved, resized or
 * made another kind. The minimap draws only that, so it is worked out again only for such a
 * patch. Typing sends a patch every 50 ms that changes only a title or a text, and on a
 * 10,000 block board working the minimap out again for each one would cost a keystroke its
 * frame (docs/architecture/canvas.md, Keystroke). The check costs one lookup per block the
 * patch carries.
 */
import type { SceneBlock } from "@notorious/canvas";
import { FRAME } from "@notorious/model/blocks";

/**
 * The parts of a block the minimap draws.
 */
type Shape = Pick<SceneBlock, "id" | "kind" | "x" | "y" | "w" | "h">;

/**
 * Whether `patch` adds, removes, moves, resizes or changes the kind of any block, given each
 * block as it was before the patch (`before`, undefined for a block not on the board).
 */
export function patchReshapes(
  before: (id: string) => Shape | undefined,
  patch: { readonly blocks: readonly SceneBlock[]; readonly removed: readonly string[] },
): boolean {
  if (patch.removed.length > 0) return true;
  for (const block of patch.blocks) {
    const previous = before(block.id);
    if (previous === undefined || previous.kind !== block.kind) return true;
    // Object.is reads a NaN that stays NaN as the same place, never as a change every patch.
    const moved = !Object.is(previous.x, block.x) || !Object.is(previous.y, block.y);
    if (moved || !Object.is(previous.w, block.w) || !Object.is(previous.h, block.h)) return true;
  }
  return false;
}

/**
 * Whether `patch` adds, removes or changes a frame in any way, its name and whether it hides its
 * content among them, or makes a block a frame or no longer one: what the Frames panel lists
 * (#104). Typing into a card changes no frame, so it costs one lookup per block.
 */
export function patchTouchesFrames(
  before: (id: string) => Pick<SceneBlock, "kind"> | undefined,
  patch: { readonly blocks: readonly SceneBlock[]; readonly removed: readonly string[] },
): boolean {
  for (const block of patch.blocks) {
    if (block.kind === FRAME.kind || before(block.id)?.kind === FRAME.kind) return true;
  }
  return patch.removed.some((id) => before(id)?.kind === FRAME.kind);
}
