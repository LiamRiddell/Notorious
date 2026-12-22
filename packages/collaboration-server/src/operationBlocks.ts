/**
 * @module
 *
 * The error an operation raises, and the helpers that name, create and step the blocks an operation touches.
 */
import { type BlockLock, type Board } from "@notorious/model";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  type BoardOperation,
  isCommentOperation,
  MAX_READ_BLOCKS,
  type RefusalCode,
} from "@notorious/protocol";

/**
 * Why a command's edits were refused: an InvalidOperationError (`board.operation-refused`) that keeps
 * the collaboration protocol's refusal code as its `reason`, which is what the agent or the page
 * is told.
 */
export class OperationError extends InvalidOperationError {
  readonly reason: RefusalCode;

  constructor(reason: RefusalCode, message: string) {
    super({ code: "board.operation-refused", message, context: { reason } });
    this.name = "OperationError";
    this.reason = reason;
  }
}

/**
 * The deepest frame nesting the board accepts.
 */
export const MAX_DEPTH = 64;

/**
 * A block with no lock.
 */
export const UNLOCKED: BlockLock = Object.freeze({ locked: false, by: null });

/**
 * The blocks a command adds.
 */
export function addedBlocks(operations: readonly BoardOperation[]): string[] {
  return operations.flatMap((
    operation,
  ) => (operation.action === "add" ? [operation.block.id] : []));
}

/**
 * The blocks a command adds that no other block it adds holds, in the order added: the copies a
 * duplicate or a paste made, which the writer selects (ADR-0066).
 */
export function createdBlocks(operations: readonly BoardOperation[]): string[] {
  const added = new Set(addedBlocks(operations));
  return operations.flatMap((operation) =>
    operation.action === "add" &&
      (operation.block.parent === undefined || !added.has(operation.block.parent))
      ? [operation.block.id]
      : []
  );
}

/**
 * The blocks an undo or redo changed that are on the board after it, once each and in order:
 * the top-level blocks it put back, and every other block its edits name. A frame a block was
 * moved into is not named, nor anything the step removed. What the writer selects (#196).
 */
export function steppedBlocks(board: Board, operations: readonly BoardOperation[]): string[] {
  const added = new Set(createdBlocks(operations));
  const stepped = new Set<string>();
  for (const operation of operations) {
    const id = operation.action === "add"
      ? (added.has(operation.block.id) ? operation.block.id : undefined)
      : namedBlock(operation);
    if (id !== undefined && board.hasBlock(id)) stepped.add(id);
    if (stepped.size === MAX_READ_BLOCKS) break;
  }
  return [...stepped];
}

/**
 * The first block edits need to find on the board that is not there and that they do not add
 * themselves, or undefined: what an undo is refused for when someone removed the block since.
 * A connector drawn again needs the block at each end that is not a point on the board (#839).
 */
export function missingBlock(
  board: Board,
  operations: readonly BoardOperation[],
): string | undefined {
  const added = new Set(addedBlocks(operations));
  for (const operation of operations) {
    const needed = [namedBlock(operation)];
    if (operation.action === "add") needed.push(operation.block.parent);
    if (operation.action === "parent") needed.push(operation.parent ?? undefined);
    if (operation.action === "reconnect") needed.push(operation.block);
    if (operation.action === "connect") needed.push(...blockEnds(operation));
    for (const id of needed) {
      if (id !== undefined && !added.has(id) && !board.hasBlock(id)) return id;
    }
  }
  return undefined;
}

/**
 * The blocks a connector drawn by `operation` joins: each end that is a block, not a point.
 */
function blockEnds(operation: EditOf<"connect">): string[] {
  return [operation.from, operation.to].filter((end) => typeof end === "string");
}

/**
 * The block an edit names, or undefined for an addition or an edit of a connector.
 */
export function namedBlock(operation: BoardOperation): string | undefined {
  // A comment names a thread, never a block (ADR-0192).
  if (isCommentOperation(operation)) return undefined;
  // Every other edit is named here, so a new one has to say whether it is of a block.
  switch (operation.action) {
    case "add":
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
      return undefined;
    case "z":
      return operation.item === "block" ? operation.id : undefined;
    case "move":
    case "resize":
    case "title":
    case "collapse":
    case "fold":
    case "parent":
    case "insert":
    case "delete":
    case "remove":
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
    case "react":
    case "frameOrder":
    case "convert":
    case "tableEdit":
      return operation.id;
    case "lock":
      // A line's lock edit names no block.
      return operation.item === "connector" ? undefined : operation.id;
  }
}

/**
 * One edit of a command, narrowed to the kind named by `Kind`.
 */
export type EditOf<Kind extends BoardOperation["action"]> = Extract<
  BoardOperation,
  { action: Kind }
>;
