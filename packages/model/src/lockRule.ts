/**
 * @module
 * What a stored lock refuses (#132, ADR-0071). A block locked in place keeps its position, size,
 * text, title, fold, style, frame, stacking, the board a board link opens and existence until
 * someone unlocks it, for every
 * writer, person or agent. What only reads it or reaches it from outside stays allowed: a
 * connector drawn to it or taken away, a block dropped into a locked frame, a copy of it. A
 * connector locks the same way (#1099, ADR-0300): a locked line keeps its ends, bends, labels,
 * style, stacking and existence, and so does the block at its end, which cannot be removed while a
 * locked line is attached to it. Locking a block does not lock the lines at its ends, nor locking
 * a line the blocks, so a locked block with free lines and a locked line between free blocks both
 * stand. Locking
 * a frame locks the frame alone, so the blocks inside stay free, and a locked card inside a frame
 * that moves goes with it, as long as it moves exactly as far as the frame does. People outrank
 * agents: an agent may unlock what an agent locked, never what a person locked.
 *
 * A locked layer (ADR-0134) locks every block on it the same way, and also refuses a block put on
 * it: added to it, framed or grouped into a block on it, or moved to it from another layer. Its
 * blocks stay locked until the layer is unlocked; they cannot be unlocked one by one.
 *
 * ```mermaid
 * flowchart TB
 *   EDIT["An edit of a command"] --> TARGET{"lockedTarget: which block it changes"}
 *   TARGET -->|"none: connect, add, lock"| ALLOWED["Allowed"]
 *   TARGET -->|"a locked block"| CARRIED{"A move as far as a frame around it moves?"}
 *   CARRIED -->|"yes"| ALLOWED
 *   CARRIED -->|"no"| REFUSED["locked_block: Locked by Ana"]
 *   EDIT -->|"an agent unlocking a person's lock"| NOT["not_allowed"]
 * ```
 */
import type {
  BoardOperation,
  CommentOperation,
  Layer,
  LockOwner,
  WriterKind,
} from "@notorious/protocol";
import { isCommentOperation, lockedMessage } from "@notorious/protocol";
import type { BlockLock } from "./boardTypes.ts";
import { MAX_FRAME_DEPTH } from "./limits.ts";
import type { PointerGrant } from "@notorious/protocol/contentPointer";

/**
 * The block an edit changes in a way a lock refuses, or null for an edit a lock never refuses:
 * adding a block (into a locked frame too), a connector drawn, moved to another block, restyled,
 * labeled, bent, reversed or removed (a locked connector refuses those itself, see
 * `lockedConnector`), a connector's stacking key, the board's start view and its tags, and the
 * lock edit itself, which has a rule of its own. Tagging a block is a change to it (ADR-0123), and
 * so is moving it to another layer (ADR-0134) and folding away what it leads to, as collapsing it
 * is (ADR-0139); a layer's own edits are not. A reaction (ADR-0184) is never refused: it answers a
 * block without changing it, so a locked block takes reactions, and neither is a frame's place in
 * the order of frames (ADR-0205).
 */
export function lockedTarget(operation: BoardOperation): string | null {
  // A comment is allowed on a locked block (ADR-0192): it changes no block.
  return isCommentOperation(operation) ? null : blockTarget(operation);
}

/**
 * The block an edit that is not about comments changes in a way a lock refuses, or null.
 */
function blockTarget(operation: Exclude<BoardOperation, CommentOperation>): string | null {
  switch (operation.action) {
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
    // Converting a block to another kind is a change to it (#173, ADR-0225).
    case "convert":
    // Every change to a table's columns, rows, cells, view or files is a change to it (ADR-0331).
    case "tableEdit":
      return operation.id;
    case "z":
      return operation.item === "block" ? operation.id : null;
    // Adding, connectors and the board's own settings are never refused by a lock.
    case "add":
    case "connect":
    case "disconnect":
    case "reconnect":
    case "line":
    case "label":
    case "waypoints":
    case "reverse":
    case "lock":
    // A reaction is an answer to a block, not a change to it, as a comment would be (ADR-0184).
    case "react":
    // A frame's place in the order of frames is the board's running order, not a change to the
    // frame, so a locked frame can still be moved up or down the Frames panel (ADR-0205).
    case "frameOrder":
    case "startView":
    case "background":
    case "tag":
    case "tagRemove":
    case "layer":
    case "layerRemove":
      return null;
  }
}

/**
 * The connector an edit changes in a way a lock refuses (#1099), or null: its ends moved, taken
 * away or reversed, its bends, labels, line style and stacking key. Drawing one (`connect`) and
 * the lock edit itself are not refused.
 */
export function lockedConnector(operation: BoardOperation): string | null {
  if (isCommentOperation(operation)) return null;
  switch (operation.action) {
    case "disconnect":
    case "reconnect":
    case "line":
    case "label":
    case "waypoints":
    case "reverse":
      return operation.id;
    case "z":
      return operation.item === "connector" ? operation.id : null;
    default:
      return null;
  }
}

/**
 * The board as the lock rule reads it, with the earlier edits of the command already counted.
 */
export interface LockLookup {
  /**
   * Whether a block is locked and who locked it, or undefined for no such block.
   */
  lockOf(id: string): BlockLock | undefined;
  /**
   * Whether a connector is locked and who locked it, or undefined for no such connector.
   */
  connectorLockOf(id: string): BlockLock | undefined;
  /**
   * The id of a locked connector attached to block `id`, or undefined for none.
   */
  lockedLineOn(id: string): string | undefined;
  /**
   * The frame a block sits in, or null.
   */
  parentOf(id: string): string | null;
  /**
   * Where a block's top left corner is before the command, or undefined for no such block.
   */
  placeOf(id: string): { readonly x: number; readonly y: number } | undefined;
}

/**
 * Who is writing, as the lock rule weighs them: an agent cannot unlock a person's lock.
 */
export interface LockWriter {
  readonly kind: WriterKind;
  readonly name: string;
  /**
   * The board's clock, in milliseconds since the epoch, when the edits are applied: the time a
   * comment message is stamped with (ADR-0192). The system clock when left out.
   */
  readonly now?: number;
  /**
   * Whether the edits are an undo or a redo.
   */
  readonly restoring?: boolean;
  /**
   * The assets the core vouched this run may point at, each with its type (ADR-0404 §2); none
   * for a run the core did not vouch for.
   */
  readonly grants?: readonly PointerGrant[];
}

/**
 * Why an edit was refused by a lock: `locked_block` for a change to a locked block, or
 * `not_allowed` for an agent unlocking a person's lock; with the block and a message naming who.
 */
export interface LockRefusal {
  readonly code: "locked_block" | "not_allowed";
  readonly block: string;
  readonly owner: LockOwner | null;
  readonly message: string;
}

/**
 * The refusal for a change to `block`, locked by `owner`, as edit `at` of its command.
 */
function lockedRefusal(block: string, owner: LockOwner | null, at: number): LockRefusal {
  return {
    code: "locked_block",
    block,
    owner,
    message: `${lockedMessage(owner)}. Unlock block ${block} to change it (edit ${at + 1})`,
  };
}

/**
 * The refusal for a change to the connector `line`, locked by `owner`, as edit `at` of its command.
 */
function lockedLineRefusal(line: string, owner: LockOwner | null, at: number): LockRefusal {
  return {
    code: "locked_block",
    block: line,
    owner,
    message: `${lockedMessage(owner)}. Unlock connector ${line} to change it (edit ${at + 1})`,
  };
}

/**
 * The refusal for removing `block`, which a locked connector `line` is attached to.
 */
function lineHeldRefusal(block: string, line: string, at: number): LockRefusal {
  return {
    code: "locked_block",
    block,
    owner: null,
    message: `Block ${block} has the locked connector ${line} attached. Unlock connector ${line} ` +
      `to remove the block (edit ${at + 1})`,
  };
}

/**
 * Why an agent may not unlock `id`, a person's lock, as edit `at`.
 */
function personLocked(id: string, owner: LockOwner, kind: string, at: number): LockRefusal {
  return {
    code: "not_allowed",
    block: id,
    owner,
    message: `${lockedMessage(owner)}, a person; an agent cannot unlock ${kind} ` +
      `${id} (edit ${at + 1}). Ask them to unlock it`,
  };
}

/**
 * Whether a move of `id` to `to` is its frame's move carrying it: some frame around it, not
 * locked itself, moves in the same command by exactly as far.
 */
function carried(
  id: string,
  to: { readonly x: number; readonly y: number },
  moves: ReadonlyMap<string, { readonly x: number; readonly y: number }>,
  lookup: LockLookup,
): boolean {
  const from = lookup.placeOf(id);
  if (from === undefined) return false;
  const seen = new Set<string>([id]);
  let at = lookup.parentOf(id);
  for (let depth = 0; at !== null && !seen.has(at) && depth <= MAX_FRAME_DEPTH; depth++) {
    seen.add(at);
    const frameTo = moves.get(at);
    const frameFrom = lookup.placeOf(at);
    if (frameTo !== undefined && frameFrom !== undefined && lookup.lockOf(at)?.locked !== true) {
      return frameTo.x - frameFrom.x === to.x - from.x && frameTo.y - frameFrom.y === to.y - from.y;
    }
    at = lookup.parentOf(at);
  }
  return false;
}

/**
 * No frames put back.
 */
const NONE_RESTORED: ReadonlySet<string> = new Set();

/**
 * Why edit `at` of a command is refused by a lock, or null when no lock stops it. `moves` holds
 * every move of the command, by block, so a locked card carried by its frame's move is let
 * through; `writer` is who sends the command. `restored` holds the frames an undo or a redo puts
 * back: a locked card may go back into one of them, since removing that frame handed the card
 * out of it without changing the card (ADR-0093). A command a person or an agent sends restores
 * nothing, so framing a locked card is still refused.
 */
export function lockRefusal(
  operation: BoardOperation,
  at: number,
  writer: LockWriter,
  moves: ReadonlyMap<string, { readonly x: number; readonly y: number }>,
  lookup: LockLookup,
  restored: ReadonlySet<string> = NONE_RESTORED,
): LockRefusal | null {
  if (operation.action === "lock") {
    // Only an agent unlocking can be refused: it may not undo a person's lock. Nothing else reads
    // the block, so a person unlocking 10,000 blocks reads none of their locks here.
    if (operation.locked || writer.kind !== "agent") return null;
    const line = operation.item === "connector";
    const lock = line ? lookup.connectorLockOf(operation.id) : lookup.lockOf(operation.id);
    if (lock?.locked !== true || lock.by === null || lock.by.kind !== "person") return null;
    return personLocked(operation.id, lock.by, line ? "connector" : "block", at);
  }
  const line = lockedConnector(operation);
  if (line !== null) {
    const held = lookup.connectorLockOf(line);
    return held?.locked === true ? lockedLineRefusal(line, held.by, at) : null;
  }
  if (operation.action === "remove") {
    const attached = lookup.lockedLineOn(operation.id);
    if (attached !== undefined) return lineHeldRefusal(operation.id, attached, at);
  }
  const target = lockedTarget(operation);
  if (target === null) return null;
  const lock = lookup.lockOf(target);
  if (lock?.locked !== true) return null;
  if (operation.action === "move" && carried(target, operation, moves, lookup)) return null;
  if (
    operation.action === "parent" && operation.parent !== null && restored.has(operation.parent)
  ) {
    return null;
  }
  return lockedRefusal(target, lock.by, at);
}

/**
 * The board's layers as the layer lock reads them, with the earlier edits of the command counted
 * (ADR-0134).
 */
export interface LayerLookup {
  /**
   * The layer a block is on, or undefined for no such block.
   */
  layerOf(id: string): Layer | undefined;
  /**
   * The layer with id `id`, Default for null, or undefined for no such layer.
   */
  layer(id: string | null): Layer | undefined;
}

/**
 * The refusal for edit `at` of a command, which changes or puts `block` on the locked `layer`.
 */
function layerRefusal(block: string, layer: Layer, at: number): LockRefusal {
  return {
    code: "locked_block",
    block,
    owner: null,
    message: `Block ${block} is on the locked layer ${layer.name}. Unlock the layer to change ` +
      `what is on it (edit ${at + 1})`,
  };
}

/**
 * The layer edit `at` puts a block on, other than the one it is on: an added block's (its holder's
 * when it is held), a holder's for a block framed or grouped, and the one a block moves to.
 */
function destinationOf(operation: BoardOperation, lookup: LayerLookup): Layer | undefined {
  switch (operation.action) {
    case "add": {
      const { parent, layer } = operation.block;
      if (parent !== undefined && parent !== null) return lookup.layerOf(parent);
      return lookup.layer(layer ?? null);
    }
    case "parent":
      return operation.parent === null ? undefined : lookup.layerOf(operation.parent);
    case "blockLayer":
      return lookup.layer(operation.layer);
    default:
      return undefined;
  }
}

/**
 * Why edit `at` of a command is refused by a locked layer (ADR-0134), or null: a change to a block
 * on a locked layer, or a block put on one. An edit of the layers themselves never is, so a locked
 * layer can always be unlocked, renamed, moved or removed.
 */
export function layerLockRefusal(
  operation: BoardOperation,
  at: number,
  lookup: LayerLookup,
): LockRefusal | null {
  const target = lockedTarget(operation);
  const current = target === null ? undefined : lookup.layerOf(target);
  if (target !== null && current?.locked === true) return layerRefusal(target, current, at);
  const destination = destinationOf(operation, lookup);
  if (destination?.locked !== true) return null;
  const block = operation.action === "add" ? operation.block.id : target ?? "";
  return layerRefusal(block, destination, at);
}
