/**
 * @module
 * Which existing blocks a command changes, for the lock table and the activity stream: the blocks
 * it edits, the frames a block goes into or comes out of, a removed frame's contents, and the
 * tables whose cells, rows or files it edits.
 */
import type { Board } from "@notorious/model";
import { type BoardOperation, isCommentOperation } from "@notorious/protocol";

/**
 * The existing blocks a command changes, which the lock table must let the writer change:
 * the blocks edited, the frames a block is put into or taken out of (their contents change),
 * and for a removal, the blocks inside it (they leave the frame). Connectors are not locked:
 * drawing a connector to a locked block, or moving an end onto one, is allowed.
 */
export function touchedBlocks(board: Board, operations: readonly BoardOperation[]): Set<string> {
  // A command removing many blocks asks for each one's contents: the board reads its frames once.
  return board.indexed(() => touchedOf(board, operations));
}

/**
 * The existing blocks a command changes, as `touchedBlocks` reads them.
 */
function touchedOf(board: Board, operations: readonly BoardOperation[]): Set<string> {
  const touched = new Set<string>();
  const added = new Set<string>();
  for (const operation of operations) {
    // Locking a line touches no block: a line is not held (#1099).
    if (operation.action === "lock" && operation.item === "connector") continue;
    noteTouched(board, operation, touched, added);
  }
  // Blocks the command itself adds are new; nobody else can hold a lock on them.
  for (const id of added) touched.delete(id);
  return touched;
}

/**
 * Notes in `touched` the three blocks a change of frame touches: the block, the parent it leaves
 * and the parent it joins.
 */
function noteParentChange(
  board: Board,
  operation: Extract<BoardOperation, { action: "parent" }>,
  touched: Set<string>,
): void {
  for (const id of [operation.id, board.parentOf(operation.id), operation.parent]) {
    if (id !== null) touched.add(id);
  }
}

/**
 * Notes in `touched` the existing blocks one edit changes, and in `added` the block it adds.
 * Locking a block in place is a change to it: someone holding it must let go first.
 * A reaction (ADR-0184) and a frame's place in the order of frames (ADR-0205) never wait on a
 * lock.
 */
function noteTouched(
  board: Board,
  operation: BoardOperation,
  touched: Set<string>,
  added: Set<string>,
): void {
  // A comment names no block (ADR-0192), and a table's rows take no hold of it (ADR-0331).
  if (isCommentOperation(operation) || noteTableTouched(operation, touched)) return;
  switch (operation.action) {
    case "add":
      added.add(operation.block.id);
      if (operation.block.parent !== undefined) touched.add(operation.block.parent);
      return;
    case "move":
    case "resize":
    case "title":
    case "collapse":
    case "fold":
    case "insert":
    case "delete":
    case "style":
    case "target":
    case "format":
    case "rotate":
    case "flip":
    case "picture":
    case "point":
    case "mark":
    case "list":
    case "link":
    case "blockTag":
    case "blockLayer":
    case "convert":
    // Locking a block in place is a change to it: someone holding it must let go first.
    case "lock":
      touched.add(operation.id);
      return;
    case "parent":
      return noteParentChange(board, operation, touched);
    case "remove":
      touched.add(operation.id);
      for (const child of board.childrenOf(operation.id)) touched.add(child);
      return;
    case "z":
      // A connector's key is not locked, as drawing one to a locked block is not.
      if (operation.item === "block") touched.add(operation.id);
      return;
    case "connect":
    case "disconnect":
    case "reconnect":
    case "line":
    case "label":
    case "waypoints":
    case "reverse":
    case "startView":
    case "background":
    case "tag":
    case "tagRemove":
    case "layer":
    case "layerRemove":
    case "react":
    case "frameOrder":
      return;
  }
}

/**
 * The changes to a table that wait on a hold of it (ADR-0331): its columns and its view, which
 * every row reads. A row, a cell or a row's files never wait on one.
 */
const TABLE_SHAPE_CHANGES: ReadonlySet<string> = new Set(["column", "columnRemove", "view"]);

/**
 * Notes in `touched` the table a `tableEdit` changes when the change takes it (its columns or its
 * view), and answers whether `operation` was a table edit at all. Rows, cells and files are edited
 * part by part, so several writers add rows at once (data-sources.md, ADR-0331).
 */
function noteTableTouched(operation: BoardOperation, touched: Set<string>): boolean {
  if (operation.action !== "tableEdit") return false;
  if (TABLE_SHAPE_CHANGES.has(operation.edit.change)) touched.add(operation.id);
  return true;
}

/**
 * The blocks a change reports to the activity stream: those it `changed`, and the tables it edits
 * (#1480). A cell, a row or a row's files take no hold of the table (`touchedBlocks`), but the
 * change is still to the table, so the stream names it and a reader of that stream (the search
 * index) reads it again.
 */
export function withEditedTables(
  changed: readonly string[],
  operations: readonly BoardOperation[],
): string[] {
  const tables = operations.flatMap((
    operation,
  ) => (operation.action === "tableEdit" ? [operation.id] : []));
  return [...new Set([...changed, ...tables])];
}
