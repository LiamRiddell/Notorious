/**
 * @module
 * What a board's `read` answers (docs/architecture/collaboration-protocol.md): the blocks and the
 * connectors that go with them, at most MAX_READ_BLOCKS of each, read from the board itself or
 * from a run transaction's working copy (ADR-0413).
 */
import { type Board, isAmong } from "@notorious/model";
import { type BlockView, type ConnectorView, MAX_READ_BLOCKS } from "@notorious/protocol";

/**
 * The blocks a read answers from `board`: every block, or the ones named, with what their frames
 * hold for `contents`, at most MAX_READ_BLOCKS; and the connectors that go with them: every one
 * for a whole-board read, those among the blocks for `contents`, none otherwise.
 */
export function readViews(
  board: Board,
  blocks: readonly string[] | null,
  contents: boolean,
): { views: BlockView[]; connectors: ConnectorView[] } {
  const views: BlockView[] = [];
  if (blocks === null) {
    for (const block of board.blocks().values()) {
      if (views.length >= MAX_READ_BLOCKS) break;
      views.push(block);
    }
    return { views, connectors: firstOf(board.connectors().values(), () => true) };
  }
  // Named blocks are read one by one, so a small read stays cheap on a large board.
  const names = contents ? [...blocks, ...board.descendantsOf(blocks)] : blocks;
  for (const name of names.slice(0, MAX_READ_BLOCKS)) {
    const block = board.block(name);
    if (block !== undefined) views.push(block);
  }
  if (!contents) return { views, connectors: [] };
  // The connectors among the blocks: each block one attaches to is one of them (`isAmong`).
  const ids = new Set(views.map((block) => block.id));
  return {
    views,
    connectors: firstOf(board.connectors().values(), (connector) => isAmong(connector, ids)),
  };
}

/**
 * The first MAX_READ_BLOCKS of `items` that `keep` takes, in order: a read answers at most that
 * many connectors, whatever the board holds (#479), so one reply stays within what its schema
 * reads and what a reader can take.
 */
export function firstOf<Item>(items: Iterable<Item>, keep: (item: Item) => boolean): Item[] {
  const found: Item[] = [];
  for (const item of items) {
    if (found.length >= MAX_READ_BLOCKS) break;
    if (keep(item)) found.push(item);
  }
  return found;
}
