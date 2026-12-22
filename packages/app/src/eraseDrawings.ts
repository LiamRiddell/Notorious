/**
 * @module
 * What the eraser does when it is let go (#201, ADR-0107): the drawings it marked are removed in
 * one change and one undo step, or, with the precision eraser, each is replaced by the pieces of
 * its line the eraser did not pass over, within its reach and half the line's width, at most 100
 * a drawing. A drawing locked in place, or one someone else holds, is left as it is, and the board
 * says so. One swipe changes at most what one change holds (MAX_RUN_OPERATIONS, #1324): a drawing
 * whose calls would pass it is left whole and counted, and the board says to erase again. Only
 * drawings are ever erased: an id of any other kind is ignored. The board's controller and the
 * story harness both erase here.
 */
import type { Point, SceneBlock } from "@notorious/canvas";
import {
  blockDefinition,
  type BlockKind,
  erasable,
  eraseAlong,
  isBlockKind,
  placedStroke,
  strokeInk,
  strokePointsInBox,
} from "@notorious/model/blocks";
import { MAX_RUN_OPERATIONS } from "@notorious/protocol";
import { addBlock, type CommandCall, newItemId } from "./edits.ts";

/**
 * What a swipe of the eraser sends, and what it left alone.
 */
export interface Erasure {
  readonly calls: readonly CommandCall[];
  /**
   * How many marked drawings were locked in place, and who holds those someone else holds.
   */
  readonly locked: number;
  readonly heldBy: readonly string[];
  /**
   * How many marked drawings were left whole because erasing them too would pass what one change
   * holds.
   */
  readonly left: number;
}

/**
 * How the eraser was let go: whether with precision, the path it took and its reach, in board units.
 */
export interface EraseSwipe {
  readonly precise: boolean;
  readonly path: readonly Point[];
  readonly reach: number;
}

/**
 * What the status line says when someone else holds a drawing the eraser passed over.
 */
export function heldDrawingMessage(holder: string): string {
  return `Held by ${holder}, so not erased`;
}

/**
 * The calls that put a drawing's pieces back after the precision eraser cut it, none when the
 * eraser left it whole.
 */
function pieceCalls(
  kind: BlockKind,
  block: SceneBlock,
  swipe: EraseSwipe,
  blocks: readonly SceneBlock[],
  newId: () => string,
): CommandCall[] | null {
  const { width } = strokeInk(block);
  const line = strokePointsInBox(block).map((point) => ({
    x: point.x + block.x,
    y: point.y + block.y,
    pressure: point.pressure,
  }));
  const pieces = eraseAlong(line, swipe.path, swipe.reach + width / 2);
  if (pieces.length === 1 && pieces[0]?.length === line.length) return null;
  const calls: CommandCall[] = [{ command: "board.block.remove", input: { id: block.id } }];
  for (const piece of pieces) {
    const placed = placedStroke(piece, width);
    if (placed === null) continue;
    const { box } = placed;
    const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const added = addBlock(kind, middle, blocks, newId(), "", undefined, {
      width: box.w,
      height: box.h,
      style: block.style,
      points: placed.points,
    });
    calls.push(...added.calls);
  }
  return calls;
}

/**
 * What erasing the drawings `ids` sends: each removed, or with precision cut into what is left,
 * in at most `room` calls (what one change holds unless a test says less). A drawing whose calls
 * would pass `room` is left whole and counted in `left`; a later, smaller one may still fit.
 */
export function eraseDrawings(
  ids: readonly string[],
  blocks: readonly SceneBlock[],
  heldBy: (id: string) => string | undefined,
  swipe: EraseSwipe,
  newId: () => string = () => newItemId("b"),
  room: number = MAX_RUN_OPERATIONS,
): Erasure {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const calls: CommandCall[] = [];
  let locked = 0;
  let left = 0;
  const holders: string[] = [];
  for (const id of new Set(ids)) {
    // Only a drawing is erased, and not one locked in place or held by someone else.
    const block = byId.get(id);
    const kind = block?.kind;
    if (block === undefined || kind === undefined || !isBlockKind(kind)) continue;
    if (!erasable(blockDefinition(kind))) continue;
    if (block.locked) {
      locked++;
      continue;
    }
    const holder = heldBy(id);
    if (holder !== undefined) {
      if (!holders.includes(holder)) holders.push(holder);
      continue;
    }
    // Whole, or with precision replaced by the pieces the eraser left.
    const erased: readonly CommandCall[] = swipe.precise
      ? pieceCalls(kind, block, swipe, blocks, newId) ?? []
      : [{ command: "board.block.remove", input: { id } }];
    // A drawing that would pass what one change holds stays whole, to be erased again.
    if (calls.length + erased.length > room) left++;
    else calls.push(...erased);
  }
  return { calls, locked, heldBy: holders, left };
}
