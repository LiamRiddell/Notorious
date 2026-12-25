/**
 * @module
 * How many blocks and connectors one change added, changed and removed. History counts what its
 * replay reads and the activity log counts the edits as they are made, and both ask the same
 * question of each item: was it there before, and is it there after? So a row reads the same in
 * either place.
 *
 * ```mermaid
 * flowchart LR
 *   REPLAY["A change replayed"] -->|"each item's last value and its new one"| ITEM["countItem"]
 *   EDITS["Edits and their inverse"] --> LIVE["countsOfEdits"] -->|"each item named"| ITEM
 *   ITEM --> COUNTS["added, changed, removed"]
 * ```
 */
import type { Board } from "@notorious/model";
import type { BoardOperation, ChangeCounts } from "@notorious/protocol";
import { namedConnector } from "./absentItems.ts";
import { addedBlocks, namedBlock } from "./operationBlocks.ts";

/**
 * The blocks and connectors edits add under an id the board already holds, because the same edits
 * remove it first.
 */
export interface Readded {
  readonly blocks: ReadonlySet<string>;
  readonly connectors: ReadonlySet<string>;
}

/**
 * Counts with nothing in them yet.
 */
export function noCounts(): ChangeCounts {
  return {
    blocks: { added: 0, changed: 0, removed: 0 },
    connectors: { added: 0, changed: 0, removed: 0 },
  };
}

/**
 * Counts one item a change named, by whether it was there `before` the change and `after` it. An
 * item that was in neither is not counted.
 */
export function countItem(
  into: ChangeCounts["blocks"],
  before: boolean,
  after: boolean,
): void {
  if (before && after) into.changed++;
  else if (after) into.added++;
  else if (before) into.removed++;
}

/**
 * The connectors edits draw.
 */
function drawnConnectors(operations: readonly BoardOperation[]): string[] {
  return operations.flatMap((operation) => operation.action === "connect" ? [operation.id] : []);
}

/**
 * The items `operations` add that `board` holds now, read before they are applied.
 */
export function readdedBy(board: Board, operations: readonly BoardOperation[]): Readded {
  return {
    blocks: new Set(addedBlocks(operations).filter((id) => board.hasBlock(id))),
    connectors: new Set(drawnConnectors(operations).filter((id) => board.hasConnector(id))),
  };
}

/**
 * The connector an edit changes. A lock on a line is one too, which `namedConnector` leaves out
 * since an undo does not look for the line there.
 */
function connectorOf(operation: BoardOperation): string | undefined {
  if (operation.action === "lock" && operation.item === "connector") return operation.id;
  return namedConnector(operation);
}

/**
 * What edits already applied to `board` added, changed and removed. `inverse` undoes them, and so
 * names what they reached without saying so: the lines a removed block took with it and the blocks
 * a removed frame let go. `readded` is what `readdedBy` answered before they were applied.
 */
export function countsOfEdits(
  board: Board,
  operations: readonly BoardOperation[],
  inverse: readonly BoardOperation[],
  readded: Readded,
): ChangeCounts {
  const newBlocks = new Set(addedBlocks(operations));
  const newConnectors = new Set(drawnConnectors(operations));
  const blocks = new Set(newBlocks);
  const connectors = new Set<string>();
  for (const edits of [operations, inverse]) {
    for (const edit of edits) {
      const block = namedBlock(edit);
      if (block !== undefined) blocks.add(block);
      const connector = connectorOf(edit);
      if (connector !== undefined) connectors.add(connector);
    }
  }
  const counts = noCounts();
  for (const id of blocks) {
    countItem(counts.blocks, !newBlocks.has(id) || readded.blocks.has(id), board.hasBlock(id));
  }
  for (const id of connectors) {
    const before = !newConnectors.has(id) || readded.connectors.has(id);
    countItem(counts.connectors, before, board.hasConnector(id));
  }
  return counts;
}

/**
 * The counts of a change that only changed `blocks` blocks.
 */
export function onlyChanged(blocks: number): ChangeCounts {
  const counts = noCounts();
  counts.blocks.changed = blocks;
  return counts;
}
