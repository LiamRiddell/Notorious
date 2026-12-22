/**
 * @module
 * What an undo or redo does about items someone else removed since (#196, #839). An undo entry's
 * edits were worked out when its change was made, so by the time it is undone a block or a
 * connector it names may be gone. A removal of a block already gone, or of a connector already
 * gone, is done already and is left out. A connector the entry would draw again to a block that is
 * gone, and that the entry does not put back itself, cannot be drawn, so it is left out with every
 * later edit of it, and the rest of the entry still applies: undoing the removal of a sticky brings
 * the sticky back with its text even when the block at a connector's other end was removed since.
 * The blocks such a connector would have joined are named, so the writer is told whose removal
 * was kept. When nothing of an entry is left, the board actor refuses it naming who removed the
 * block (`missingBlock`) or the connector (`missingConnector`).
 *
 * ```mermaid
 * flowchart LR
 *   ENTRY["An undo entry's edits"] --> EACH["Each edit, in order"]
 *   EACH -->|"removes a block or connector already gone"| DONE["Left out: done already"]
 *   EACH -->|"draws a connector to a block that is gone"| CUT["Left out, with later edits of it"]
 *   CUT --> ENDS["The gone block named: Kept Ana's later change"]
 *   EACH -->|"anything else"| KEEP["Applied"]
 * ```
 */
import type { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { addedBlocks } from "./operationBlocks.ts";

/**
 * An undo entry's edits split by what is gone from the board: the edits that still apply, and
 * the blocks gone from the board that a connector left out would have joined.
 */
export interface AbsentSplit {
  /**
   * The edits to apply, in their order.
   */
  readonly kept: BoardOperation[];
  /**
   * The blocks a left-out connector would have joined that are gone, once each, in order.
   */
  readonly ends: readonly string[];
}

/**
 * The connector an edit is of, or undefined for an edit of a block or of the board.
 */
export function namedConnector(operation: BoardOperation): string | undefined {
  switch (operation.action) {
    case "connect":
    case "disconnect":
    case "reconnect":
    case "line":
    case "label":
    case "waypoints":
    case "reverse":
      return operation.id;
    case "z":
      return operation.item === "connector" ? operation.id : undefined;
    default:
      return undefined;
  }
}

/**
 * The connectors edits are of, once each, in order: what a change records its writer against, so
 * an undo refused for a connector someone removed can name them.
 */
export function connectorsNamed(operations: readonly BoardOperation[]): string[] {
  const named = new Set<string>();
  for (const operation of operations) {
    const id = namedConnector(operation);
    if (id !== undefined) named.add(id);
  }
  return [...named];
}

/**
 * The first connector edits need to find on the board that is not there and that they do not
 * draw themselves first, or undefined: what an undo is refused for when someone removed the
 * connector since.
 */
export function missingConnector(
  board: Board,
  operations: readonly BoardOperation[],
): string | undefined {
  const drawn = new Set<string>();
  for (const operation of operations) {
    if (operation.action === "connect") {
      drawn.add(operation.id);
      continue;
    }
    const id = namedConnector(operation);
    if (id !== undefined && !drawn.has(id) && !board.hasConnector(id)) return id;
  }
  return undefined;
}

/**
 * The block ends of a `connect` edit that are not on the board and that `added` does not put
 * back, once each. A free end, a point on the board, needs no block.
 */
export function goneEnds(
  board: Board,
  operation: Extract<BoardOperation, { action: "connect" }>,
  added: ReadonlySet<string>,
): string[] {
  const gone = new Set<string>();
  for (const end of [operation.from, operation.to]) {
    if (typeof end === "string" && !added.has(end) && !board.hasBlock(end)) gone.add(end);
  }
  return [...gone];
}

/**
 * Splits an undo entry's edits by what is gone from `board`, as the module comment describes: a
 * removal of a block or a connector already gone is left out, as is a connector drawn to a block
 * that is gone and that the edits do not add, with every later edit of that connector.
 */
export function leaveOutAbsent(board: Board, operations: readonly BoardOperation[]): AbsentSplit {
  const added = new Set(addedBlocks(operations));
  // Connectors the kept edits draw, and connectors left out because an end is gone.
  const drawn = new Set<string>();
  const cut = new Set<string>();
  const ends = new Set<string>();
  const kept: BoardOperation[] = [];
  for (const operation of operations) {
    if (alreadyDone(board, operation, added, drawn)) continue;
    if (operation.action === "connect") {
      const gone = goneEnds(board, operation, added);
      for (const end of gone) ends.add(end);
      if (gone.length > 0) {
        cut.add(operation.id);
        continue;
      }
      drawn.add(operation.id);
    }
    // A later edit of a connector left out has nothing to change.
    const connector = namedConnector(operation);
    if (connector !== undefined && cut.has(connector) && !drawn.has(connector)) continue;
    kept.push(operation);
  }
  return { kept, ends: [...ends] };
}

/**
 * True when an edit removes a block or a connector that is gone already: a block not on the board
 * and not added by the edits, or a connector not on the board and not drawn by the edits before it.
 */
function alreadyDone(
  board: Board,
  operation: BoardOperation,
  added: ReadonlySet<string>,
  drawn: ReadonlySet<string>,
): boolean {
  if (operation.action === "remove") {
    return !added.has(operation.id) && !board.hasBlock(operation.id);
  }
  if (operation.action === "disconnect") {
    return !drawn.has(operation.id) && !board.hasConnector(operation.id);
  }
  return false;
}
