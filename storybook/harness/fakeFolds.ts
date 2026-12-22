/**
 * @module
 * Folds on the stories' in-memory board (#550, ADR-0139): `board.block.fold` folds or unfolds
 * each block named, as the core does, refusing a block it does not hold and folding a block no
 * connector leaves for another block. What a fold hides is the scene's to work out, from the
 * blocks and connectors the board sends it.
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";

/**
 * The parts of the stories' board draft a fold reads and writes.
 */
export interface FoldDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly connectors: ReadonlyMap<string, SceneConnector>;
  readonly changedBlocks: Set<string>;
}

/**
 * Whether a connector of `draft` leaves block `id` for another block.
 */
function leadsOn(draft: FoldDraft, id: string): boolean {
  for (const connector of draft.connectors.values()) {
    if (
      connector.from === id && typeof connector.to === "string" &&
      connector.to !== id
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Folds each block of `ids`, or unfolds it with `folded` false, or answers why not.
 */
export function foldInDraft(
  draft: FoldDraft,
  ids: unknown,
  folded: unknown,
): string | undefined {
  if (!Array.isArray(ids)) return "not ids";
  if (typeof folded !== "boolean") return "not true or false";
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if ((block.folded === true) === folded) continue;
    if (folded && !leadsOn(draft, block.id)) {
      return `block ${block.id} leads to no other block`;
    }
    const { folded: _old, ...rest } = block;
    draft.blocks.set(block.id, folded ? { ...rest, folded: true } : rest);
    draft.changedBlocks.add(block.id);
  }
  return undefined;
}
