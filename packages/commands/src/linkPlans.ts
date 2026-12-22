/**
 * @module
 *
 * The board link's part in the commands (ADR-0072): adding a card checks its target against its
 * kind, re-pointing one (`board.link.retarget`) is one edit and one undo step, and a read answers
 * each card with its target resolved against the vault the reader works in. A card is never
 * pointed at the board it is on by a command; only a paste may carry one, which reads `self`.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["board.block.add: kind boardLink, target"] --> CHECK["Target: a kind that links, not this board"]
 *   RETARGET["board.link.retarget: block, target"] --> CHECK
 *   CHECK --> EDIT["add or target edit, one undo step"]
 *   READ["board.block.read"] --> RESOLVE["resolveLink against the vault"] --> ANSWER["target, targetName, targetProject, targetState"]
 * ```
 */
import type { Board } from "@notorious/model";
import { blockDefinition, resolveLink, type VaultBoards } from "@notorious/model/blocks";
import type {
  BlocksMessage,
  BlockSpecification,
  BoardOperation,
  CommentThreadView,
} from "@notorious/protocol";
import { CommandError, type PlanPlace, type RequestAnswer } from "./registry.ts";

/**
 * Refuses a target that is the board the card is on, with `self_link` naming the field.
 */
function refuseSelf(target: string, at: PlanPlace, path: string): void {
  if (at.board !== null && target === at.board) {
    throw new CommandError("self_link", `${path}: a board link cannot point at its own board`);
  }
}

/**
 * The edit that adds `block`: a kind that links to a board needs a target, never this board,
 * and every other kind takes none; a drawing needs its points, an image its picture and a link
 * card its address. Refused with `bad_block` or `self_link`, naming the field.
 */
export function planAdd(block: BlockSpecification, at: PlanPlace): BoardOperation[] {
  const definition = blockDefinition(block.kind);
  const noun = definition?.noun.indefinite ?? "this block";
  if (definition?.fields.target === true) {
    if (block.target === undefined) {
      throw new CommandError("bad_block", `block.target: ${noun} needs the board it links to`);
    }
    refuseSelf(block.target, at, "block.target");
  } else if (block.target !== undefined) {
    throw new CommandError("bad_block", `block.target: ${noun} links to no board`);
  }
  // A drawing needs its points, and no other kind takes them (ADR-0106).
  if ((block.points !== undefined) !== (definition?.fields.points === true)) {
    const why = block.points === undefined ? "needs its points" : "is not drawn from points";
    throw new CommandError("bad_block", `block.points: ${noun} ${why}`);
  }
  // An image needs its picture, and no other kind takes one (ADR-0117).
  if ((block.image !== undefined) !== (definition?.fields.image === true)) {
    const why = block.image === undefined ? "needs its picture" : "shows no picture";
    throw new CommandError("bad_block", `block.image: ${noun} ${why}`);
  }
  // Only a table holds a table's data (ADR-0331).
  if (block.table !== undefined && definition?.fields.table !== true) {
    throw new CommandError("bad_block", `block.table: ${noun} holds no table`);
  }
  // A link card needs the address it stands for (ADR-0120); any other kind may take one or none.
  if (block.href === undefined && definition?.fields.linkCard === true) {
    throw new CommandError("bad_block", `block.href: ${noun} needs its address`);
  }
  return [{ action: "add", block }];
}

/**
 * The edit that points board link `block` at `target`: refused `missing` for no such block,
 * `bad_block` for a block that links to no board, and `self_link` for this board.
 */
export function planRetarget(
  input: { readonly block: string; readonly target: string },
  board: Board,
  at: PlanPlace,
): BoardOperation[] {
  const kind = board.kindOf(input.block);
  if (kind === undefined) throw new CommandError("missing", `block: no block ${input.block}`);
  const definition = blockDefinition(kind);
  if (definition?.fields.target !== true) {
    const noun = definition?.noun.indefinite ?? "this block";
    throw new CommandError("bad_block", `block: ${input.block} is ${noun}, not a board link`);
  }
  refuseSelf(input.target, at, "target");
  return [{ action: "target", id: input.block, target: input.target }];
}

/**
 * What `board.block.read` answers: the blocks and connectors read, each board link with its
 * target resolved against `vault` (`targetState`, and the board's name and project when the
 * vault knows it), on the board the reply came from.
 */
export function readAnswer(reply: BlocksMessage, vault: VaultBoards): RequestAnswer {
  const blocks = reply.blocks.map((block) =>
    blockDefinition(block.kind)?.fields.target === true
      ? { ...block, ...resolveLink(block.target, reply.board, vault) }
      : block
  );
  // The relationships the read asked for go beside the blocks (ADR-0320).
  const relationships = reply.relationships === undefined
    ? {}
    : { relationships: reply.relationships };
  return {
    ok: true,
    value: { blocks, connectors: reply.connectors, ...commentsOfRead(reply), ...relationships },
  };
}

/**
 * The comment threads a `board.block.read` answer carries beside the blocks, when the reply holds
 * any (ADR-0192). The threads are the board's, read whether the comments plugin is on or off.
 */
function commentsOfRead(
  reply: BlocksMessage,
): { readonly comments?: readonly CommentThreadView[] } {
  return reply.comments === undefined ? {} : { comments: reply.comments };
}
