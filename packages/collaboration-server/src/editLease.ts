/**
 * @module
 * What stops a writer beginning to edit a block (ADR-0187), beyond another writer's lock: the
 * block itself locked in place (ADR-0071) or sitting on a locked layer (ADR-0134). Both are
 * stored on the board and refuse every change to the block, so an editor that began would only
 * be refused on its first keystroke; the lease is refused at the door instead, with the same
 * `locked_block` code and the same sentence a change would get.
 */
import type { Board } from "@notorious/model";
import { lockedMessage } from "@notorious/protocol";

/**
 * Why `block` cannot be edited because the board stores a lock on it, or null when it can.
 * Answers null for a block the board does not hold: the caller refuses that as missing.
 */
export function storedLockReason(board: Board, block: string): string | null {
  const lock = board.lockOf(block);
  if (lock === undefined) return null;
  if (lock.locked) return `${lockedMessage(lock.by)}. Unlock block ${block} to change it`;
  const layer = board.layerOf(block);
  if (layer?.locked === true) {
    return `Block ${block} is on the locked layer ${layer.name}. Unlock the layer to change ` +
      "what is on it";
  }
  return null;
}
