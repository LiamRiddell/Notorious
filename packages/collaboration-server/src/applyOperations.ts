/**
 * @module
 *
 * Checking and applying operations: each kind of operation and the batch that runs them.
 */
import {
  type Board,
  BoardError,
  ConnectorStyleError,
  groupFits,
  groupsAround,
  type LockWriter,
} from "@notorious/model";
import { inverseOf } from "@notorious/commands";
import {
  type BoardOperation,
  type CommentOperation,
  isCommentOperation,
  pulse,
  type RefusalCode,
} from "@notorious/protocol";
import { REFUSED_COMMAND } from "./commitMessage.ts";
import { addedBlocks, type EditOf, namedBlock, OperationError } from "./operationBlocks.ts";
import { PendingBoard } from "./pendingBoard.ts";

/**
 * Checks every edit against the board, in order, as if the ones before it had been applied, for
 * an undo or a redo when `restoring`. Throws an OperationError naming the first edit that would
 * be refused.
 */
export function checkOperations(
  board: Board,
  operations: readonly BoardOperation[],
  writer: LockWriter,
  restoring = false,
): void {
  const pending = new PendingBoard(board, writer, operations, restoring);
  // A run of 30,000 edits takes seconds on a busy machine: each one pulses (#1436).
  board.indexed(() =>
    operations.forEach((operation, at) => {
      pulse();
      pending.check(operation, at);
    })
  );
}

/**
 * Applies one checked edit to a connector: drawing it, removing it or moving one of its ends.
 */
function applyConnectorOperation(
  board: Board,
  operation: EditOf<
    "connect" | "disconnect" | "reconnect" | "line" | "label" | "waypoints" | "reverse"
  >,
): void {
  if (operation.action === "line" || operation.action === "reverse") {
    applyLineOperation(board, operation);
  } else if (operation.action === "waypoints") {
    board.setConnectorWaypoints(operation.id, operation.points);
  } else if (operation.action === "label") {
    const { id, label, text, position, orientation, size, color } = operation;
    board.setConnectorLabel(id, label, { text, position, orientation, size, color });
  } else if (operation.action === "connect") {
    const { id, from, to, label, z } = operation;
    board.addConnector(id, from, to, label ?? "", z, operation);
  } else if (operation.action === "disconnect") {
    board.removeConnector(operation.id);
  } else {
    const target = operation.point ?? operation.block;
    if (target === undefined) {
      throw new BoardError("bad_connector", "an end moves to a block or a point");
    }
    board.reconnect(operation.id, operation.end, target, operation.anchor);
  }
}

/**
 * Runs a connector style check, refusing edit `at` with `bad_style` naming the field.
 */
export function lineChecked(at: number, run: () => unknown): void {
  try {
    run();
  } catch (error) {
    if (!(error instanceof ConnectorStyleError)) throw error;
    throw new OperationError("bad_style", `edit ${at + 1}: ${error.message}`);
  }
}

/**
 * Applies one checked edit of a connector's look (ADR-0100): its style, or its direction.
 */
function applyLineOperation(board: Board, operation: EditOf<"line"> | EditOf<"reverse">): void {
  if (operation.action === "line") board.setConnectorStyle(operation.id, operation.style);
  else board.reverseConnector(operation.id);
}

/**
 * The block whose text an edit changes, or undefined for an edit that changes no text: an added
 * block (its first text), characters inserted or deleted, and a new title. Formatting a run, a
 * list, a style or a move leaves the author as it was.
 */
export function textChangedBlock(operation: BoardOperation): string | undefined {
  switch (operation.action) {
    case "add":
      return operation.block.id;
    case "insert":
    case "delete":
    case "title":
      return operation.id;
    default:
      return undefined;
  }
}

/**
 * Applies one checked edit, then records the writer as the author of the sticky whose text it
 * changed (#206, ADR-0185). The author is the writer the server knows, never a field of the edit,
 * so no client names one; a block of a kind that records no author is left as it is.
 */
function applyOperation(
  board: Board,
  operation: BoardOperation,
  writer: LockWriter,
): void {
  applyEdit(board, operation, writer);
  const changed = textChangedBlock(operation);
  if (changed !== undefined) board.stampAuthor(changed, { kind: writer.kind, name: writer.name });
}

/**
 * The edits that leave a block changed, as a person would say it: every edit of a block but its
 * removal (it is gone) and a reaction (a reaction is not an edit of the block). A comment names a
 * thread and a connector edit names none of these ids, so neither stamps a block.
 */
function editedBlocks(operations: readonly BoardOperation[]): Set<string> {
  const edited = new Set<string>();
  for (const operation of operations) {
    if (operation.action === "remove" || operation.action === "react") continue;
    // A fold is stamped on its record, which the card reads as its last change (ADR-0344).
    if (operation.action === "collapse") continue;
    const id = operation.action === "add" ? operation.block.id : namedBlock(operation);
    if (id !== undefined) edited.add(id);
  }
  return edited;
}

/**
 * Stamps the blocks a command made and changed with the writer and the server's own clock (#227,
 * ADR-0226), once per block however many edits touched it, so a run of keystrokes writes one
 * stamp each. Neither the writer nor the time is a field of any edit, so no client names a stamp.
 */
function stampBlocks(
  board: Board,
  operations: readonly BoardOperation[],
  writer: LockWriter,
): void {
  // An undo or a redo stamps nothing: it brings back what was, with the stamps it read.
  if (writer.restoring === true) return;
  const by = { kind: writer.kind, name: writer.name };
  // A clock that is not a whole, non-negative number of milliseconds falls back to the system's.
  const given = writer.now;
  const at = given !== undefined && Number.isSafeInteger(given) && given >= 0 ? given : Date.now();
  const made = new Set(addedBlocks(operations));
  // The folds of the command are stamped once, on the records they become.
  if (operations.some((operation) => operation.action === "collapse")) {
    board.noteFoldWriter(by, at);
  }
  // One stamper for the whole command checks the writer and the time once, not once per block.
  const stamp = board.stamper(by, at);
  for (const id of editedBlocks(operations)) {
    pulse();
    stamp(id, made.has(id));
  }
}

/**
 * Applies one checked `add` edit. A copy keeps the reactions the board can vouch for (#894,
 * ADR-0184): the writer's own and those the block it was copied from holds. Nothing else the edit
 * says about who reacted is believed, so no one reacts through an add on another's behalf.
 */
function applyAdd(
  board: Board,
  operation: EditOf<"add">,
  writer: LockWriter,
): void {
  board.addBlock(operation.block);
  // An undo or a redo brings the block back stamped as it was (#227); an edit a client sends
  // never reaches here with a stamp, the check refuses it.
  if (writer.restoring === true) {
    board.restoreStamps(operation.block.id, operation.block.created, operation.block.edited);
  }
  if (operation.block.reactions === undefined) return;
  // An undo or a redo puts back a block with the reactions the server read from the board itself,
  // so the board vouches for them all; an edit a client sends never gets that.
  if (writer.restoring === true) {
    board.restoreReactions(operation.block.id, operation.block.reactions);
    return;
  }
  board.carryReactions(
    operation.block.id,
    operation.block.reactions,
    { kind: writer.kind, name: writer.name },
    operation.block.reactionsOf,
  );
}

/**
 * Applies one checked edit: a comment edit to the comments, any other to the board.
 */
function applyEdit(
  board: Board,
  operation: BoardOperation,
  writer: LockWriter,
): void {
  if (isCommentOperation(operation)) return applyCommentOperation(board, operation, writer);
  applyBlockOperation(board, operation, writer);
}

/**
 * Applies one checked edit of a block's place, size, title, folding or frame.
 */
function applyPlace(
  board: Board,
  operation: EditOf<"move" | "resize" | "title" | "collapse" | "parent">,
): void {
  if (operation.action === "move") board.moveBlock(operation.id, operation.x, operation.y);
  else if (operation.action === "resize") board.resizeBlock(operation.id, operation.w, operation.h);
  else if (operation.action === "title") board.setTitle(operation.id, operation.title);
  else if (operation.action === "collapse") board.setCollapsed(operation.id, operation.collapsed);
  else board.setParent(operation.id, operation.parent);
}

/**
 * Applies one checked edit that is not about comments.
 */
function applyBlockOperation(
  board: Board,
  operation: Exclude<BoardOperation, CommentOperation>,
  writer: LockWriter,
): void {
  // The edit was checked before any was applied, so each call is expected to succeed; a
  // refusal here is a rule the check does not know, and applyOperations reverts the whole command.
  switch (operation.action) {
    case "add":
      return applyAdd(board, operation, writer);
    case "move":
    case "resize":
    case "title":
    case "collapse":
    case "parent":
      return applyPlace(board, operation);
    case "insert":
    case "delete":
    case "mark":
    case "list":
      return applyTextOperation(board, operation);
    case "remove":
      return board.removeBlock(operation.id);
    case "connect":
    case "disconnect":
    case "reconnect":
    case "line":
    case "label":
    case "waypoints":
    case "reverse":
      return applyConnectorOperation(board, operation);
    case "style":
    case "z":
    case "lock":
    case "target":
    case "format":
    case "rotate":
    case "flip":
    case "link":
    case "fold":
    case "react":
    case "picture":
    case "frameOrder":
    case "convert":
      return applySetting(board, operation, writer);
    case "point":
      return board.setContent(operation.id, operation.content);
    case "tableEdit":
      return board.editTable(operation.id, operation.edit);
    case "startView":
      return board.setStartView(operation.rect);
    case "background":
      return board.setBackground(operation.name);
    case "tag":
    case "tagRemove":
    case "blockTag":
      return applyTagOperation(board, operation);
    case "layer":
    case "layerRemove":
    case "blockLayer":
      return applyLayerOperation(board, operation);
  }
}

/**
 * Applies one checked edit of the board's comments (ADR-0192). The author of a message is the
 * writer who sent the edit and its time is the board's clock, never anything the edit says.
 */
function applyCommentOperation(
  board: Board,
  operation: CommentOperation,
  writer: LockWriter,
): void {
  const author = { kind: writer.kind, name: writer.name };
  const now = writer.now ?? Date.now();
  switch (operation.action) {
    case "comment":
      return board.addComment(operation.id, operation.anchor, operation.message, author, now);
    case "commentReply":
      return board.replyComment(operation.id, operation.message, author, now);
    case "commentEdit":
      return board.editComment(operation.id, operation.message, author, now);
    case "commentMessageRemove":
      return board.removeCommentMessage(operation.id, operation.message, author);
    case "commentRemove":
      // An undo of starting a thread deletes it whoever sends it; anyone else may delete only
      // their own thread.
      return board.removeComment(operation.id, writer.restoring === true ? null : author);
    case "commentMove":
      return board.moveComment(operation.id, operation.anchor);
    case "commentRestore":
      return board.restoreComment(operation.thread);
    case "commentResolve":
      return board.resolveComment(
        operation.id,
        operation.resolved,
        author,
        now,
      );
    case "commentRead":
      return board.markCommentRead(author, operation.id, operation.message);
    case "commentUnread":
      return board.markCommentUnread(author, operation.id);
    case "commentReadAll":
      return board.markAllCommentsRead(author);
  }
}

/**
 * Applies one checked edit of layers (ADR-0134): a layer of the board set or removed, or a block
 * moved to one.
 */
function applyLayerOperation(
  board: Board,
  operation: EditOf<"layer" | "layerRemove" | "blockLayer">,
): void {
  if (operation.action === "layer") board.setLayer(operation.layer);
  else if (operation.action === "layerRemove") board.removeLayer(operation.id);
  else board.setBlockLayer(operation.id, operation.layer);
}

/**
 * Applies one checked edit to a block's text: inserting or deleting characters, marking a span
 * or setting its lines' list format (ADR-0121).
 */
function applyTextOperation(
  board: Board,
  operation: Extract<BoardOperation, { action: "insert" | "delete" | "mark" | "list" }>,
): void {
  switch (operation.action) {
    case "insert": {
      const { marks, lines } = operation;
      board.insertText(operation.id, operation.at, operation.text, {
        ...(marks === undefined ? {} : { marks }),
        ...(lines === undefined ? {} : { lines }),
      });
      return;
    }
    case "delete":
      board.deleteText(operation.id, operation.at, operation.length);
      return;
    case "mark":
      board.markText(operation.id, operation.from, operation.to, operation.mark, operation.value);
      return;
    case "list":
      board.setList(operation.id, operation.from, operation.to, operation.list, operation.indent);
      return;
  }
}

/**
 * Applies one checked edit of tags (ADR-0123): a tag of the board added, renamed, recolored or
 * removed, or a tag put on a block or taken off.
 */
function applyTagOperation(
  board: Board,
  operation: EditOf<"tag" | "tagRemove" | "blockTag">,
): void {
  // Each is one call on the board, which checks the name and the color the protocol could not.
  switch (operation.action) {
    case "tag":
      return board.setTag(operation.tag);
    case "tagRemove":
      return board.removeTag(operation.id);
    case "blockTag":
      return board.setBlockTag(operation.id, operation.tag, operation.on);
  }
}

/**
 * Applies one checked edit that sets something of a block: its style, its stacking key (or a
 * connector's), its lock, a board link's target, a frame's format, how far it is turned, whether
 * it is mirrored (ADR-0218) or what it links to, a frame's place in the order of frames, or the writer's reaction to a block.
 */
function applySetting(
  board: Board,
  operation: EditOf<
    | "style"
    | "z"
    | "lock"
    | "target"
    | "format"
    | "rotate"
    | "flip"
    | "link"
    | "fold"
    | "react"
    | "frameOrder"
    | "convert"
    | "picture"
  >,
  writer: LockWriter,
): void {
  switch (operation.action) {
    case "style":
      board.setStyle(operation.id, operation.style);
      return;
    case "z":
      board.setZ(operation.item, operation.id, operation.z);
      return;
    case "lock":
      // The block or the line names who wrote the lock: the writer, never what the edit says.
      if (operation.item === "connector") {
        board.setConnectorLocked(operation.id, operation.locked, {
          kind: writer.kind,
          name: writer.name,
        });
      } else {
        board.setLocked(operation.id, operation.locked, { kind: writer.kind, name: writer.name });
      }
      return;
    case "target":
      board.setTarget(operation.id, operation.target);
      return;
    case "format": {
      const { action: _action, id, ...options } = operation;
      board.setFrameOptions(id, options);
      return;
    }
    case "rotate":
      board.rotateBlock(operation.id, operation.rotation);
      return;
    case "flip": {
      const { action: _action, id, ...flags } = operation;
      board.flipBlock(id, flags);
      return;
    }
    case "link":
      board.setHref(operation.id, operation.href);
      return;
    case "fold":
      board.setFolded(operation.id, operation.folded);
      return;
    case "frameOrder":
      board.setFrameOrder(operation.id, operation.frameOrder);
      return;
    case "convert":
      board.convertBlock(operation.id, operation.kind);
      return;
    case "react":
      // The reaction is the writer's own: the session names it, never what the edit says
      // (ADR-0184).
      board.setReaction(operation.id, operation.emoji, {
        kind: writer.kind,
        name: writer.name,
      }, operation.on);
      return;
    case "picture":
      board.setPicture(operation.id, operation.image);
      return;
  }
}

/**
 * The edits that can change a group's members or their bounds, after which the groups around
 * their blocks are fitted again (ADR-0126). Typing in a member, styling or stacking it never does,
 * so a keystroke reads no group.
 */
const RESHAPING: ReadonlySet<string> = new Set([
  "add",
  "move",
  "resize",
  "rotate",
  "parent",
  "remove",
]);

const BOARD_CODES: ReadonlyMap<string, RefusalCode> = new Map<string, RefusalCode>([
  ["missing", "missing"],
  ["exists", "exists"],
  ["bad_style", "bad_style"],
  ["bad_z", "bad_z"],
  ["bad_block", "bad_block"],
  ["bad_connector", "invalid"],
  ["locked_block", "locked_block"],
  ["bad_comment", "invalid"],
  ["not_author", "not_allowed"],
]);

/**
 * The run of a block's text an edit works on, or null for an edit that names no text position.
 */
export function textRunOf(
  operation: BoardOperation,
): { readonly id: string; readonly from: number; readonly to: number } | null {
  switch (operation.action) {
    case "insert":
      return { id: operation.id, from: operation.at, to: operation.at };
    case "delete":
      return { id: operation.id, from: operation.at, to: operation.at + operation.length };
    case "mark":
    case "list":
      return { id: operation.id, from: operation.from, to: operation.to };
    default:
      return null;
  }
}

/**
 * Refuses edit `at` when its position, or either end of its run, falls inside a character of the
 * text as the edits before it left it: an emoji or another character beyond the first 65,536
 * takes two UTF-16 units, and text is edited by whole characters. Without this, the text's own
 * refusal came from inside the CRDT as an error the server could not answer.
 */
export function refuseCut(board: Board, operation: BoardOperation, at: number): void {
  const run = textRunOf(operation);
  if (run === null) return;
  const problem = board.textRunProblem(run.id, run.from, run.to);
  if (problem !== null) throw new OperationError("invalid", `edit ${at + 1}: ${problem}`);
}

/**
 * Checks and applies a command's edits as one change, committed with `message`, and answers
 * the edits that undo it. `writer` is who sends it: the locks it may change and the name a
 * lock it writes carries; `restoring` says the edits are an undo or a redo. Throws an
 * OperationError, with the board unchanged, when any edit is refused.
 */
export function applyOperations(
  board: Board,
  operations: readonly BoardOperation[],
  message: string,
  writer: LockWriter,
  restoring = false,
): BoardOperation[] {
  checkOperations(board, operations, writer, restoring);
  // What the edits that write in the writer's name read of them: their time, and whether this is
  // an undo or a redo (ADR-0192).
  const acting: LockWriter = { ...writer, restoring };
  const mark = board.document.mark();
  // The edits that undo each edit, read from the board just before it is applied.
  const inverses: BoardOperation[][] = [];
  try {
    // The board keeps its frames and connectors read once while the edits go in, so removing
    // 2,000 blocks reads it once (ADR-0093); the revert below runs after the links are dropped.
    board.indexed(() => {
      // The groups around what the edits name, before and after, are fitted to their members
      // once the edits are in (ADR-0126), each fit undone with the change.
      const named = blocksNamed(operations.filter((edit) => RESHAPING.has(edit.action)));
      const groups = groupsAround(board, named);
      for (const [at, operation] of operations.entries()) {
        // A position inside a character is refused before the undo reads the text there.
        refuseCut(board, operation, at);
        // The thread cannot read a ping until the change is in, so it says it is working.
        pulse();
        inverses.push(inverseOf(board, operation, { kind: writer.kind, name: writer.name }));
        applyOperation(board, operation, acting);
      }
      stampBlocks(board, operations, acting);
      for (const group of groupsAround(board, named)) groups.add(group);
      for (const fit of groupFits(board, groups)) {
        inverses.push(inverseOf(board, fit));
        applyOperation(board, fit, acting);
      }
    });
  } catch (error) {
    board.revertTo(mark, REFUSED_COMMAND);
    if (error instanceof OperationError) throw error;
    if (error instanceof BoardError) {
      throw new OperationError(BOARD_CODES.get(error.problem) ?? "invalid", error.message);
    }
    throw error;
  }
  board.commit(message);
  // Undo the last edit first.
  return inverses.reverse().flat();
}

/**
 * The blocks edits name, once each: an added block's own id, and every other block an edit is
 * of. Connectors are left out.
 */
export function blocksNamed(operations: readonly BoardOperation[]): string[] {
  const named = new Set<string>();
  for (const operation of operations) {
    const id = operation.action === "add" ? operation.block.id : namedBlock(operation);
    if (id !== undefined) named.add(id);
  }
  return [...named];
}
