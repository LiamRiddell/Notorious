/**
 * @module
 * How `board.block.flip` plans against a board (#163, ADR-0218): the model's flip rules
 * (`planFlip`) read the board's blocks, what each frame and group holds and its connectors, and
 * what they change becomes edits of one change: a `move` for each block that changes place, a
 * `flip` for each block of a kind that flips, a `rotate` for each angle that becomes its negative,
 * a `reconnect` for each connector end whose anchor mirrors, and a `waypoints` edit for each line
 * whose bends mirror. A block named that is not on the board is refused by name; one locked in
 * place is left out. A flip that changes nothing sends nothing, so it makes no undo step.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["ids, axis"] --> CHECK["Every id on the board, or missing"]
 *   CHECK --> PLAN["planFlip over the board"]
 *   PLAN --> EDITS["move, flip, rotate, reconnect, waypoints: one change"]
 * ```
 */
import { boardFitSource, CommandError, type PlanBoard as Board } from "@notorious/commands";
import { type FlipPlan, type FlipSource, planFlip } from "@notorious/model/blocks";
import type { BoardOperation, FlipAxis } from "@notorious/protocol";

/**
 * The most blocks one flip names.
 */
export const MAX_FLIPPED_BLOCKS = 10_000;

/**
 * `board` as a flip reads it: its blocks, what each frame and group holds, found in one pass the
 * first time it is asked, and its connectors.
 */
export function boardFlipSource(board: Board): FlipSource {
  const fit = boardFitSource(board);
  return {
    block: (id) => board.block(id),
    childrenOf: (id) => fit.childrenOf(id),
    connectors: () => board.connectors().values(),
  };
}

/**
 * A flip's plan as edits, in the order the board applies them: the blocks' places, flags and
 * angles, then the connectors' ends and bends.
 */
export function flipOperations(plan: FlipPlan): BoardOperation[] {
  const edits: BoardOperation[] = [];
  // Each block's place, then its flags, then its angle.
  for (const block of plan.blocks) {
    const source = { id: block.id };
    if (block.x !== undefined && block.y !== undefined) {
      edits.push({ action: "move", ...source, x: block.x, y: block.y });
    }
    if (block.flipX !== undefined || block.flipY !== undefined) {
      edits.push({
        action: "flip",
        ...source,
        ...(block.flipX === undefined ? {} : { flipX: block.flipX }),
        ...(block.flipY === undefined ? {} : { flipY: block.flipY }),
      });
    }
    if (block.rotation !== undefined) {
      edits.push({ action: "rotate", ...source, rotation: block.rotation });
    }
  }
  // Then each connector end whose anchor mirrors, and each line whose bends mirror.
  for (const end of plan.ends) {
    edits.push({
      action: "reconnect",
      id: end.connector,
      end: end.end,
      block: end.block,
      anchor: end.anchor,
    });
  }
  for (const line of plan.lines) {
    edits.push({ action: "waypoints", id: line.connector, points: [...line.points] });
  }
  return edits;
}

/**
 * The edits that flip blocks `ids` on `axis` (#163, ADR-0218). Refused `missing` naming the first
 * block that is not on the board.
 */
export function planFlipEdits(
  board: Board,
  ids: readonly string[],
  axis: FlipAxis,
): BoardOperation[] {
  for (const id of ids) {
    if (!board.hasBlock(id)) throw new CommandError("missing", `ids: no block ${id}`);
  }
  return flipOperations(planFlip(ids, axis, boardFlipSource(board)));
}
